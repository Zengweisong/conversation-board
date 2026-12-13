use crate::codex_dispatch::Server;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, AppHandle, Manager};
use uuid::Uuid;

const PROFILE_FILE: &str = "board-quota-account.json";

#[derive(Default)]
pub struct QuotaLogin(Mutex<Option<bool>>);

#[derive(Deserialize, Serialize)]
pub struct QuotaAccount {
    id: String,
    email: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaWindow {
    used_percent: i64,
    window_duration_mins: Option<u64>,
    resets_at: Option<i64>,
}

#[derive(Deserialize)]
struct QuotaWindows {
    primary: Option<QuotaWindow>,
    secondary: Option<QuotaWindow>,
}

fn profiles_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|_| "无法定位额度账号目录")?
        .join("quota-accounts"))
}

fn profile_home(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    let id = Uuid::parse_str(id).map_err(|_| "找不到该额度账号")?;
    let root = profiles_dir(app)?;
    let home = root.join(id.to_string());
    let root_path = root.canonicalize().map_err(|_| "找不到该额度账号")?;
    let home_path = home.canonicalize().map_err(|_| "找不到该额度账号")?;
    if home_path.parent() != Some(root_path.as_path()) || home_path.file_name() != home.file_name()
    {
        return Err("无法访问额度账号目录".into());
    }
    Ok(home)
}

fn lock_profile(home: &Path) -> Result<fs::File, String> {
    let lock = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .open(home.join("quota.lock"))
        .map_err(|_| "无法访问额度账号")?;
    lock.lock().map_err(|_| "无法访问额度账号")?;
    if !home.join(PROFILE_FILE).is_file() {
        return Err("找不到该额度账号".into());
    }
    Ok(lock)
}

#[tauri::command]
pub fn list_chatgpt_quota_accounts(app: AppHandle) -> Result<Vec<QuotaAccount>, String> {
    let entries = match fs::read_dir(profiles_dir(&app)?) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(_) => return Err("无法读取额度账号列表".into()),
    };
    let mut accounts = Vec::new();
    for entry in entries.flatten() {
        let Some(id) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        let Ok(home) = profile_home(&app, &id) else {
            continue;
        };
        if let Ok(bytes) = fs::read(home.join(PROFILE_FILE)) {
            if let Ok(account) = serde_json::from_slice::<QuotaAccount>(&bytes) {
                if account.id == id {
                    accounts.push(account);
                }
            }
        }
    }
    accounts.sort_by(|a, b| a.email.cmp(&b.email).then_with(|| a.id.cmp(&b.id)));
    Ok(accounts)
}

#[tauri::command]
pub async fn get_chatgpt_rate_limits(
    app: AppHandle,
    account_id: Option<String>,
) -> Result<Vec<QuotaWindow>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = account_id
            .as_deref()
            .map(|id| profile_home(&app, id))
            .transpose()?;
        let _lock = home.as_deref().map(lock_profile).transpose()?;
        let mut server = match &home {
            Some(home) => Server::start_quota_profile(home)?,
            None => Server::start()?,
        };
        let result = server
            .request("account/rateLimits/read", Value::Null)
            .map_err(|_| "读取失败，请检查账号登录或网络")?;
        let limits: QuotaWindows = serde_json::from_value(result["rateLimits"].clone())
            .map_err(|_| "无法识别 Codex 返回的额度数据")?;
        Ok([limits.primary, limits.secondary]
            .into_iter()
            .flatten()
            .collect())
    })
    .await
    .map_err(|_| "无法读取 ChatGPT 额度")?
}

fn login_url(value: &str) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(value).map_err(|_| "无法识别 OpenAI 登录地址")?;
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || !matches!(url.host_str(), Some("auth.openai.com" | "chatgpt.com"))
    {
        return Err("无法识别 OpenAI 登录地址".into());
    }
    Ok(url)
}

#[tauri::command]
pub fn open_chatgpt_quota_login(url: String) -> Result<(), String> {
    let link = login_url(&url)?;
    #[cfg(windows)]
    return crate::codex_desktop::open_link(&link)
        .map_err(|_| "无法打开登录页，请复制登录链接后打开".into());
    #[cfg(not(windows))]
    {
        let _ = link;
        Err("请复制登录链接后在浏览器打开".into())
    }
}

fn connect_account(
    home: &Path,
    id: String,
    login: &QuotaLogin,
    authorization: Channel<String>,
) -> Result<Option<QuotaAccount>, String> {
    let mut server = Server::start_quota_profile(home)?;
    let response = server
        .request("account/login/start", json!({ "type": "chatgpt" }))
        .map_err(|_| "无法启动 ChatGPT 登录，请检查本机 Codex 或网络")?;
    let login_id = response["loginId"].as_str().ok_or("Codex 未返回登录编号")?;
    let result = (|| {
        let link = login_url(response["authUrl"].as_str().ok_or("Codex 未返回登录地址")?)?;
        authorization
            .send(link.to_string())
            .map_err(|_| "无法显示 ChatGPT 登录地址")?;
        let deadline = Instant::now() + Duration::from_secs(600);
        loop {
            if *login.0.lock().map_err(|_| "无法检查登录状态")? == Some(true) {
                return Ok(None);
            }
            if Instant::now() >= deadline {
                return Err("登录已超时，请重新添加账号".into());
            }
            let notification = match server.read(Duration::from_millis(500)) {
                Ok(notification) => notification,
                Err(error) if error == "Codex 响应超时" => continue,
                Err(error) => return Err(error),
            };
            let params = &notification["params"];
            if notification["method"] != "account/login/completed" || params["loginId"] != login_id
            {
                continue;
            }
            if params["success"] != true {
                return Err("ChatGPT 登录未完成，请重试".into());
            }
            let account = server
                .request("account/read", json!({ "refreshToken": false }))
                .map_err(|_| "无法确认已登录的 ChatGPT 账号")?;
            let email = account["account"]["email"]
                .as_str()
                .filter(|email| !email.is_empty())
                .ok_or("无法确认已登录的 ChatGPT 邮箱")?;
            if *login.0.lock().map_err(|_| "无法检查登录状态")? == Some(true) {
                return Ok(None);
            }
            let account = QuotaAccount {
                id,
                email: email.to_owned(),
            };
            let bytes = serde_json::to_vec(&account).map_err(|_| "无法保存额度账号")?;
            let staged = home.join("board-quota-account.pending");
            fs::write(&staged, bytes)
                .and_then(|()| fs::rename(staged, home.join(PROFILE_FILE)))
                .map_err(|_| "无法保存额度账号")?;
            return Ok(Some(account));
        }
    })();
    if !matches!(result, Ok(Some(_))) {
        let _ = server.request("account/login/cancel", json!({ "loginId": login_id }));
        let _ = server.request("account/logout", Value::Null);
    }
    result
}

#[tauri::command]
pub async fn connect_chatgpt_quota_account(
    app: AppHandle,
    authorization: Channel<String>,
) -> Result<Option<QuotaAccount>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let login = app.state::<QuotaLogin>();
        {
            let mut pending = login.0.lock().map_err(|_| "无法启动额度账号登录")?;
            if pending.is_some() {
                return Err("已有一个账号正在登录".into());
            }
            *pending = Some(false);
        }
        let result = (|| {
            let id = Uuid::new_v4().to_string();
            let root = profiles_dir(&app)?;
            let home = root.join(&id);
            fs::create_dir_all(root)
                .and_then(|()| fs::create_dir(&home))
                .map_err(|_| "无法创建额度账号目录")?;
            connect_account(&home, id, &login, authorization)
        })();
        *login.0.lock().map_err(|_| "无法更新登录状态")? = None;
        result
    })
    .await
    .map_err(|_| "无法连接 ChatGPT 账号")?
}

#[tauri::command]
pub fn cancel_chatgpt_quota_login(login: tauri::State<'_, QuotaLogin>) -> Result<(), String> {
    if let Some(cancelled) = login.0.lock().map_err(|_| "无法取消登录")?.as_mut() {
        *cancelled = true;
    }
    Ok(())
}

#[tauri::command]
pub async fn remove_chatgpt_quota_account(app: AppHandle, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = profile_home(&app, &id)?;
        let _lock = lock_profile(&home)?;
        let mut server = Server::start_quota_profile(&home)?;
        server
            .request("account/logout", Value::Null)
            .map_err(|_| "无法解除该账号的授权")?;
        fs::remove_file(home.join(PROFILE_FILE)).map_err(|_| "无法移除额度账号".into())
    })
    .await
    .map_err(|_| "无法移除额度账号")?
}

#[cfg(test)]
mod tests {
    use super::login_url;

    #[test]
    fn opens_only_https_openai_login_urls() {
        assert!(login_url("https://auth.openai.com/oauth/authorize").is_ok());
        assert!(login_url("https://chatgpt.com/auth/authorize").is_ok());
        for url in [
            "http://auth.openai.com/oauth/authorize",
            "https://auth.openai.com.example.test/oauth/authorize",
            "https://auth.openai.com:8443/oauth/authorize",
            "https://name@auth.openai.com/oauth/authorize",
        ] {
            assert!(login_url(url).is_err(), "{url}");
        }
    }
}
