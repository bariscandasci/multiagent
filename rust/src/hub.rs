//! Python WebSocket hub köprüsü (`api/internal.py`).
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

#[derive(Clone)]
pub struct Hub {
    http: reqwest::Client,
    base: String,
    token: String,
}

#[derive(Default)]
pub struct Presence {
    pub online: HashSet<String>,
    pub statuses: HashMap<String, String>,
}

impl Hub {
    pub fn new(http: reqwest::Client, upstream: &str, token: &str) -> Self {
        Hub { http, base: upstream.to_string(), token: token.to_string() }
    }

    /// Yalnız verilen hesapların açık sekmelerine iletir. Hata ana işlemi bozmaz.
    pub async fn notify(&self, users: &[&str], payload: Value) {
        let r = self.http.post(format!("{}/internal/hub/notify", self.base))
            .header("x-internal-token", &self.token)
            .json(&json!({"users": users, "payload": payload}))
            .send().await;
        if let Err(e) = r { tracing::warn!("hub bildirimi gönderilemedi: {e}"); }
    }

    pub async fn broadcast(&self, payload: Value) {
        self.post("broadcast", json!({"payload": payload})).await;
    }

    /// Topluluk görünümünü üyelere yeniden gönderir.
    pub async fn community(&self, community_id: &str) {
        self.post("community", json!({"community_id": community_id})).await;
    }

    /// Profil kartının canlı kısmı: (durum, etkinlik).
    pub async fn card_live(&self, username: &str) -> (String, Value) {
        let r = self.http.post(format!("{}/internal/hub/card-live", self.base)).header("x-internal-token", &self.token).json(&json!({"username": username})).send().await;
        let v: Value = match r { Ok(resp) => resp.json().await.unwrap_or(Value::Null), Err(_) => Value::Null };
        (v["status"].as_str().unwrap_or("offline").to_string(), v.get("activity").cloned().unwrap_or(Value::Null))
    }

    /// Kullanıcı adı değişti (açık oturum + hafızadaki mesaj sahipliği).
    pub async fn rename_user(&self, old: &str, new: &str) { self.post("rename", json!({"old": old, "new": new})).await; }

    /// Hesabı kapanan kişinin açık sekmelerini odadan düşürür.
    pub async fn kick(&self, username: &str) { self.post("kick", json!({"username": username})).await; }

    /// Kanal olayı: `created` | `spawned` | `patched` (+`renamed`, `access`) | `removed`; hub durumu ve topluluk yenilemesi.
    pub async fn channel(&self, event: &str, community_id: &str, row: &Value, renamed: bool, access: bool) {
        self.post("channel", json!({"event": event, "community_id": community_id, "row": row, "renamed": renamed, "access": access})).await;
    }

    /// Ana topluluk kanalı, eski `/api/channels` uçları (topluluk yayını yapılmaz, oluşturma herkese bildirilir).
    pub async fn channel_office(&self, event: &str, row: &Value, renamed: bool, access: bool) {
        self.post("channel", json!({"event": event, "community_id": "bcd", "row": row, "renamed": renamed, "access": access, "office": true})).await;
    }

    /// Topluluktan çıkarılan kullanıcının ofis/oturum durumu.
    pub async fn drop_member(&self, community_id: &str, username: &str) {
        self.post("drop", json!({"community_id": community_id, "username": username})).await;
    }

    pub async fn after_join(&self, community_id: &str, display: &str) {
        self.post("after-join", json!({"community_id": community_id, "display": display})).await;
    }

    pub async fn boost_say(&self, community_id: &str, name: &str, level: i64, count: i64) {
        self.post("boost-say", json!({"community_id": community_id, "name": name, "level": level, "boost_count": count})).await;
    }

    pub async fn announce(&self, username: &str) {
        self.post("announce", json!({"username": username})).await;
    }

    pub async fn appearance(&self, username: &str, appearance: Value) {
        self.post("appearance", json!({"username": username, "appearance": appearance})).await;
    }

    async fn post(&self, path: &str, body: Value) {
        let r = self.http.post(format!("{}/internal/hub/{path}", self.base)).header("x-internal-token", &self.token).json(&body).send().await;
        match r {
            Err(e) => tracing::warn!("hub köprüsü ({path}) başarısız: {e}"),
            Ok(resp) if !resp.status().is_success() => tracing::warn!("hub köprüsü ({path}) durum {}", resp.status()),
            _ => {}
        }
    }

    pub async fn presence(&self) -> Presence {
        let get = async {
            let v: Value = self.http.get(format!("{}/internal/hub/presence", self.base))
                .header("x-internal-token", &self.token).send().await.ok()?.json().await.ok()?;
            Some(Presence {
                online: v["online"].as_array()?.iter().filter_map(|x| x.as_str().map(String::from)).collect(),
                statuses: v["statuses"].as_object()?.iter().filter_map(|(k, x)| x.as_str().map(|s| (k.clone(), s.to_string()))).collect(),
            })
        };
        get.await.unwrap_or_default()
    }
}
