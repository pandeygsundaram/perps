use std::{
    collections::HashMap,
    sync::{Arc, OnceLock},
};

use tokio::sync::{RwLock, mpsc, watch};
use uuid::Uuid;

#[derive(Default)]
pub struct UserManager {
    users: HashMap<Uuid, User>,
}

struct User {
    tx: mpsc::Sender<Arc<str>>,
    overloaded: watch::Sender<bool>,
}

static INSTANCE: OnceLock<RwLock<UserManager>> = OnceLock::new();

impl UserManager {
    pub fn get_instance() -> &'static RwLock<Self> {
        INSTANCE.get_or_init(|| RwLock::new(Self::default()))
    }

    pub fn add_user(
        &mut self,
        tx: mpsc::Sender<Arc<str>>,
        overloaded: watch::Sender<bool>,
    ) -> Uuid {
        let id = Uuid::new_v4();
        self.users.insert(id, User { tx, overloaded });
        id
    }

    pub fn remove_user(&mut self, id: Uuid) {
        self.users.remove(&id);
    }

    pub fn emit(&self, id: &Uuid, message: Arc<str>) {
        if let Some(user) = self.users.get(id) {
            if matches!(
                user.tx.try_send(message),
                Err(mpsc::error::TrySendError::Full(_))
            ) {
                user.overloaded.send_if_modified(|value| {
                    let changed = !*value;
                    *value = true;
                    changed
                });
            }
        }
    }
}
