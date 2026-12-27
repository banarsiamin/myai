# myai Unlimited — koi token, koi limit nahi ♾️

myai tumhara **self-hosted** hai. Iske andar:
- ❌ Koi token/credit system nahi
- ❌ Koi daily cap nahi
- ❌ Batch, scenes, queue, duration, coding files/commands par koi artificial cap nahi
- ✅ Jitna chaaho utna banao — bas Mac ki taqat, disk aur time lagega

Check karne ke liye: web app → 🚀 Auto Video → **♾️ Unlimited status**,
ya `curl http://127.0.0.1:3877/limits/audit`

## Apni safety limit lagani ho to (optional)
Default sab unlimited hai. Chaaho to env se apni limit laga sakte ho:
```bash
MYAI_MAX_SCENES=100 MYAI_MAX_BATCH=50 MYAI_MAX_QUEUE=500 bash start.sh
```
`0` ya `unlimited` = koi limit nahi.

Safety guards jo hamesha rahenge (ye limit nahi, suraksha hai):
- File/command/install sirf tumhari approval ke baad
- Dangerous command (`rm -rf`, `sudo`, `curl|sh`) hamesha block
- Disk space bahut kam ho to render rukega (`MYAI_MIN_FREE_DISK_MB`, default 512MB)
- JSON body safety 256MB (`MYAI_MAX_BODY_MB=0` = unlimited, apne risk par)
- Upload queue me 1-ghanta gap — ye Amin ka apna rule hai, spam/quota safety ke liye

## Jo limits myai hata nahi sakta (bahari sachchai)
- **Pexels/Pixabay/Openverse** free API rate limits — isliye har asset cache hota hai,
  offline wahi reuse hota hai, licence+credit save rehta hai
- **YouTube** Data API free quota + channel upload limits
- **Meta/Instagram** publishing quota, app review, public HTTPS URL ki shart
- **MacBook Air M4 16GB** — speed, garmi, RAM, disk, battery. Lambe/bade render
  ek-ek karke karo, raat ko batch chalana best hai
- **Local model** (8B/7B) ki context window aur quality — cloud model se chhota hai
- **Platform rules** — title/caption length, copyright, reused-content policy

Matlab: myai ki taraf se sab unlimited hai; rukawat sirf bahar ki duniya aur
hardware ki hai, aur queue/cache unhe bhi sambhal lete hain.
