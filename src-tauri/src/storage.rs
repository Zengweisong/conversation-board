use rusqlite::{backup::Backup, Connection, OpenFlags};
use std::{error::Error, fs, io, path::Path, time::Duration};
use tauri::Manager;

pub(crate) const DATABASE_FILE: &str = "conversation-board.db";
const LEGACY_APP: &str = "com.desktopnotes.stickynotes";
const LEGACY_DATABASE_FILE: &str = "desktop-notes.db";

pub(crate) fn initialize(app: &tauri::AppHandle) -> Result<(), Box<dyn Error>> {
    let legacy = app.path().config_dir()?.join(LEGACY_APP);
    let destination = app.path().app_config_dir()?;
    migrate_from(&legacy, &destination, crate::sync_analysis::import_legacy_credentials)
}

fn migrate_from(
    legacy: &Path,
    destination: &Path,
    import_credentials: impl FnOnce() -> Result<(), String>,
) -> Result<(), Box<dyn Error>> {
    let database = destination.join(DATABASE_FILE);
    let legacy_database = legacy.join(LEGACY_DATABASE_FILE);
    if database.try_exists()? || !legacy_database.try_exists()? {
        return Ok(());
    }
    fs::create_dir_all(destination)?;
    let lock = fs::OpenOptions::new().write(true).create(true).truncate(false)
        .open(destination.join("legacy-import.lock"))?;
    lock.lock()?;
    if database.try_exists()? {
        return Ok(());
    }

    let staged = database.with_extension("importing");
    match fs::remove_file(&staged) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error.into()),
        _ => {}
    }
    {
        let source = Connection::open_with_flags(legacy_database, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        source.busy_timeout(Duration::from_secs(5))?;
        let mut copy = Connection::open(&staged)?;
        // SQLite's backup API includes committed records that are still in the legacy WAL.
        Backup::new(&source, &mut copy)?.run_to_completion(128, Duration::from_millis(25), None)?;
        copy.pragma_update(None, "journal_mode", "DELETE")?;
        copy.pragma_update(None, "foreign_keys", true)?;
        let transaction = copy.transaction()?;
        transaction.execute_batch(crate::chat_sync::SCHEMA)?;
        transaction.execute_batch(
            "DELETE FROM notes
             WHERE NOT EXISTS (SELECT 1 FROM chat_sync_links WHERE note_id = notes.id)
               AND NOT EXISTS (SELECT 1 FROM chat_board_manual_tasks WHERE note_id = notes.id);",
        )?;
        let has_repeats: bool = transaction.query_row(
            "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'repeat_series')",
            [], |row| row.get(0),
        )?;
        if has_repeats {
            transaction.execute_batch(
                "DELETE FROM repeat_series
                 WHERE NOT EXISTS (SELECT 1 FROM notes WHERE repeat_series_id = repeat_series.id);",
            )?;
        }
        transaction.commit()?;
    }
    copy_legacy_queue(legacy, destination)?;
    import_credentials().map_err(io::Error::other)?;
    fs::rename(staged, database)?;
    Ok(())
}

fn copy_legacy_queue(legacy: &Path, destination: &Path) -> io::Result<()> {
    let entries = match fs::read_dir(legacy.join("chat-sync/queue")) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    };
    let queue = destination.join("chat-sync/queue");
    fs::create_dir_all(&queue)?;
    for entry in entries {
        let entry = entry?;
        if !entry.file_type()?.is_file() || !matches!(entry.path().extension().and_then(|ext| ext.to_str()), Some("json" | "failed")) {
            continue;
        }
        match fs::copy(entry.path(), queue.join(entry.file_name())) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
            _ => {}
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn imports_board_data_from_an_open_database_once_and_leaves_sticky_notes_independent() {
        let root = std::env::temp_dir().join(format!("conversation-board-storage-{}-{}",
            std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
        let legacy = root.join(LEGACY_APP);
        let destination = root.join("board");
        fs::create_dir_all(legacy.join("chat-sync/queue")).unwrap();
        let source = Connection::open(legacy.join(LEGACY_DATABASE_FILE)).unwrap();
        source.execute_batch(
            "PRAGMA journal_mode=WAL;
             PRAGMA wal_autocheckpoint=0;
             CREATE TABLE notes(id INTEGER PRIMARY KEY, repeat_series_id INTEGER);
             CREATE TABLE repeat_series(id INTEGER PRIMARY KEY);
             CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);
             INSERT INTO repeat_series VALUES (1), (2);
             INSERT INTO notes VALUES (1,1),(2,2),(3,NULL);
             INSERT INTO settings VALUES ('app','initial-theme');",
        ).unwrap();
        source.execute_batch(crate::chat_sync::SCHEMA).unwrap();
        source.execute_batch(
            "INSERT INTO chat_sync_links VALUES ('thread','conversation:turn',1);
             INSERT INTO chat_sync_archived_tasks VALUES (1);
             INSERT INTO chat_board_manual_tasks VALUES (3,NULL,'today',NULL);",
        ).unwrap();
        for name in ["turn.json", "turn.failed", "writing.tmp"] {
            fs::write(legacy.join("chat-sync/queue").join(name), "test").unwrap();
        }
        fs::write(legacy.join("chat-sync/enabled"), "enabled").unwrap();

        assert!(migrate_from(&legacy, &destination, || Err("retry".into())).is_err());
        assert!(!destination.join(DATABASE_FILE).exists());
        migrate_from(&legacy, &destination, || Ok(())).unwrap();
        let board = Connection::open(destination.join(DATABASE_FILE)).unwrap();
        let scalar = |db: &Connection, sql: &str| db.query_row(sql, [], |row| row.get::<_, String>(0)).unwrap();
        assert_eq!(scalar(&board, "SELECT group_concat(id) FROM notes"), "1,3");
        assert_eq!(scalar(&board, "SELECT group_concat(id) FROM repeat_series"), "1");
        assert_eq!(scalar(&board, "SELECT CAST(note_id AS TEXT) FROM chat_sync_archived_tasks"), "1");
        assert_eq!(scalar(&source, "SELECT group_concat(id) FROM notes"), "1,2,3");
        assert_eq!(scalar(&board, "SELECT value FROM settings WHERE key='app'"), "initial-theme");
        assert!(destination.join("chat-sync/queue/turn.json").exists());
        assert!(destination.join("chat-sync/queue/turn.failed").exists());
        assert!(!destination.join("chat-sync/queue/writing.tmp").exists());
        assert!(!destination.join("chat-sync/enabled").exists());
        assert!(legacy.join("chat-sync/queue/turn.json").exists());

        source.execute("UPDATE settings SET value='sticky-theme' WHERE key='app'", []).unwrap();
        board.execute("UPDATE settings SET value='board-theme' WHERE key='app'", []).unwrap();
        migrate_from(&legacy, &destination, || panic!("must only import once")).unwrap();
        assert_eq!(scalar(&source, "SELECT value FROM settings WHERE key='app'"), "sticky-theme");
        assert_eq!(scalar(&board, "SELECT value FROM settings WHERE key='app'"), "board-theme");
        drop((source, board));
        fs::remove_dir_all(root).unwrap();
    }
}
