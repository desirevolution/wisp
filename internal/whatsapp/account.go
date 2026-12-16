package whatsapp

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"time"
)

// The installation secret survives relinking and is never part of the public config.
func (s *Service) accountID(user string) *string {
	if user == "" || s.store == nil {
		return nil
	}
	const key = "accountKeyV1"
	secret := s.store.ConfigString(key, "")
	if secret == "" {
		if _, err := s.store.DB.Exec("INSERT OR IGNORE INTO app_config(key,value,updated_at) VALUES(?,?,?)", key, rand.Text(), time.Now().Unix()); err != nil {
			return nil
		}
		secret = s.store.ConfigString(key, "")
	}
	if secret == "" {
		return nil
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(user))
	id := hex.EncodeToString(mac.Sum(nil))
	return &id
}
