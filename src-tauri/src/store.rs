//! A tiny SQLite key-value store for local persistence.
//!
//! One SQLite file in the app data folder holds every collection. Values are
//! opaque JSON text written by the TypeScript side; this module never
//! interprets them. Only the narrow get/set/keys primitive is exposed — the
//! webview never runs SQL, and every statement is parameterized.

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use rusqlite::{Connection, OptionalExtension};

pub const FILE_NAME: &str = "store.sqlite3";

pub struct StoreState {
    inner: Mutex<Option<Connection>>,
    dir: PathBuf,
}

impl StoreState {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            inner: Mutex::new(None),
            dir,
        }
    }

    fn open(&self) -> Result<Connection, String> {
        fs::create_dir_all(&self.dir).map_err(|e| format!("create data dir: {e}"))?;
        let path = self.dir.join(FILE_NAME);
        let conn = Connection::open(&path).map_err(|e| format!("open store: {e}"))?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS kv (
                collection TEXT NOT NULL,
                key        TEXT NOT NULL,
                value      TEXT NOT NULL,
                PRIMARY KEY (collection, key)
            );",
        )
        .map_err(|e| format!("init store: {e}"))?;
        Ok(conn)
    }

    /// Runs `f` with the connection, opening (or creating) the store on first
    /// use. A failed open is not cached, so the next call retries.
    fn with_conn<T>(&self, f: impl FnOnce(&Connection) -> Result<T, String>) -> Result<T, String> {
        let mut guard = self
            .inner
            .lock()
            .map_err(|_| "store lock poisoned".to_string())?;
        if guard.is_none() {
            *guard = Some(self.open()?);
        }
        match guard.as_ref() {
            Some(conn) => f(conn),
            None => Err("store unavailable".to_string()),
        }
    }

    pub fn get(&self, collection: &str, key: &str) -> Result<Option<String>, String> {
        self.with_conn(|conn| {
            conn.query_row(
                "SELECT value FROM kv WHERE collection = ?1 AND key = ?2",
                rusqlite::params![collection, key],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|e| format!("get: {e}"))
        })
    }

    pub fn set(&self, collection: &str, key: &str, value: &str) -> Result<(), String> {
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO kv (collection, key, value) VALUES (?1, ?2, ?3)
                 ON CONFLICT(collection, key) DO UPDATE SET value = excluded.value",
                rusqlite::params![collection, key, value],
            )
            .map(|_| ())
            .map_err(|e| format!("set: {e}"))
        })
    }

    pub fn delete(&self, collection: &str, key: &str) -> Result<(), String> {
        self.with_conn(|conn| {
            conn.execute(
                "DELETE FROM kv WHERE collection = ?1 AND key = ?2",
                rusqlite::params![collection, key],
            )
            .map(|_| ())
            .map_err(|e| format!("delete: {e}"))
        })
    }

    pub fn keys(&self, collection: &str) -> Result<Vec<String>, String> {
        self.with_conn(|conn| {
            let mut stmt = conn
                .prepare("SELECT key FROM kv WHERE collection = ?1")
                .map_err(|e| format!("prepare keys: {e}"))?;
            let rows = stmt
                .query_map(rusqlite::params![collection], |row| row.get::<_, String>(0))
                .map_err(|e| format!("query keys: {e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("read keys: {e}"))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paths::test_util::TempDir;

    #[test]
    fn get_set_delete_keys_roundtrip() {
        let t = TempDir::new("store");
        let s = StoreState::new(t.path().join("nested"));
        assert_eq!(s.get("c", "k").unwrap(), None);
        s.set("c", "k", "v1").unwrap();
        s.set("c", "k", "v2").unwrap(); // upsert
        s.set("c", "k2", "x").unwrap();
        s.set("other", "k", "y").unwrap();
        assert_eq!(s.get("c", "k").unwrap().as_deref(), Some("v2"));
        let mut keys = s.keys("c").unwrap();
        keys.sort();
        assert_eq!(keys, vec!["k", "k2"]);
        s.delete("c", "k").unwrap();
        assert_eq!(s.get("c", "k").unwrap(), None);
        assert_eq!(s.get("other", "k").unwrap().as_deref(), Some("y"));
        assert!(t.path().join("nested").join(FILE_NAME).exists());
    }

    #[test]
    fn values_are_stored_verbatim_including_sql_metacharacters() {
        let t = TempDir::new("store-sql");
        let s = StoreState::new(t.path().to_path_buf());
        let nasty = "'); DROP TABLE kv; --";
        s.set(nasty, nasty, nasty).unwrap();
        assert_eq!(s.get(nasty, nasty).unwrap().as_deref(), Some(nasty));
        assert_eq!(s.keys(nasty).unwrap(), vec![nasty.to_string()]);
    }
}
