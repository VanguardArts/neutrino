//! A tiny SQLite key-value store for local persistence.
//!
//! One SQLite file in the app data folder holds every collection. Values are
//! opaque JSON text written by the TypeScript side; this module never
//! interprets them. Only the narrow get/set/keys primitive is exposed — the
//! webview never runs SQL.

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use rusqlite::Connection;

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

    /// Opens (or creates) the store on first use.
    fn connection(&self) -> Result<std::sync::MutexGuard<'_, Option<Connection>>, String> {
        self.inner
            .lock()
            .map_err(|_| "store lock poisoned".to_string())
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

    pub fn get(&self, collection: &str, key: &str) -> Result<Option<String>, String> {
        let mut guard = self.connection()?;
        if guard.is_none() {
            *guard = Some(self.open()?);
        }
        let conn = guard.as_ref().unwrap();
        let mut stmt = conn
            .prepare("SELECT value FROM kv WHERE collection = ?1 AND key = ?2")
            .map_err(|e| format!("prepare get: {e}"))?;
        let mut rows = stmt
            .query(rusqlite::params![collection, key])
            .map_err(|e| format!("query get: {e}"))?;
        if let Some(row) = rows.next().map_err(|e| format!("row get: {e}"))? {
            let value: String = row.get(0).map_err(|e| format!("read get: {e}"))?;
            Ok(Some(value))
        } else {
            Ok(None)
        }
    }

    pub fn set(&self, collection: &str, key: &str, value: &str) -> Result<(), String> {
        let mut guard = self.connection()?;
        if guard.is_none() {
            *guard = Some(self.open()?);
        }
        let conn = guard.as_ref().unwrap();
        conn.execute(
            "INSERT INTO kv (collection, key, value) VALUES (?1, ?2, ?3)
             ON CONFLICT(collection, key) DO UPDATE SET value = excluded.value",
            rusqlite::params![collection, key, value],
        )
        .map_err(|e| format!("set: {e}"))?;
        Ok(())
    }

    pub fn delete(&self, collection: &str, key: &str) -> Result<(), String> {
        let mut guard = self.connection()?;
        if guard.is_none() {
            *guard = Some(self.open()?);
        }
        let conn = guard.as_ref().unwrap();
        conn.execute(
            "DELETE FROM kv WHERE collection = ?1 AND key = ?2",
            rusqlite::params![collection, key],
        )
        .map_err(|e| format!("delete: {e}"))?;
        Ok(())
    }

    pub fn keys(&self, collection: &str) -> Result<Vec<String>, String> {
        let mut guard = self.connection()?;
        if guard.is_none() {
            *guard = Some(self.open()?);
        }
        let conn = guard.as_ref().unwrap();
        let mut stmt = conn
            .prepare("SELECT key FROM kv WHERE collection = ?1")
            .map_err(|e| format!("prepare keys: {e}"))?;
        let rows = stmt
            .query_map(rusqlite::params![collection], |row| row.get::<_, String>(0))
            .map_err(|e| format!("query keys: {e}"))?;
        let mut keys = Vec::new();
        for row in rows {
            keys.push(row.map_err(|e| format!("read keys: {e}"))?);
        }
        Ok(keys)
    }
}
