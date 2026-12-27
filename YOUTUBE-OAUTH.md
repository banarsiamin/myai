# YOUTUBE-OAUTH — myai se apne channel par upload (free, paid API nahi)

myai tumhare **apne** YouTube channel par upload karega, tumhari permission
se. Iske liye Google ka free OAuth setup ek baar karna padta hai.
Koi paisa nahi lagta, card nahi chahiye. Sirf upload ke time internet lagega;
video banana poora offline hai.

> Pehle samajh lo: ye setup **sirf apne channel** ke liye hai. Password
> myai ko kabhi nahi milta — Google ki apni screen par login hota hai,
> myai ko sirf ek token milta hai jo tum kabhi bhi cancel kar sakte ho
> (https://myaccount.google.com/permissions).

---

## Step 1 — Google Cloud project banao

1. https://console.cloud.google.com kholo, usi Google account se login karo
   jiska YouTube channel hai.
2. Upar project dropdown → **New Project** → naam rakho `myai` → **Create**.
3. Project select kar lo (upar naam `myai` dikhna chahiye).

## Step 2 — YouTube Data API v3 enable karo

1. Left menu → **APIs & Services → Library**.
2. Search karo: `YouTube Data API v3` → kholo → **Enable**.

## Step 3 — OAuth consent screen set karo

1. **APIs & Services → OAuth consent screen**.
2. User type: **External** → Create.
3. App name: `myai`, User support email: apna email, Developer contact: apna email.
   Baaki khaali chhod sakte ho → **Save and Continue**.
4. Scopes page par **Add or Remove Scopes** → ye wala chuno:
   - `https://www.googleapis.com/auth/youtube.upload` (upload ke liye)
   - Chaho to `https://www.googleapis.com/auth/youtube.readonly`
     (channel ki jaankari padhne ke liye)
   → Update → Save and Continue.
5. **Test users** page par apna wahi Google email add karo jiska channel hai.
   → Save and Continue → Back to Dashboard.

> ⚠️ **Testing mode ki limit:** jab tak app "Testing" me hai, login token
> **7 din me expire** ho jata hai — har hafte dobara connect karna padega.
> Isse bachne ke liye consent screen page par **Publish App** kar do.
> Apne personal use ke liye Google ki verification aam taur par nahi mangta;
> agar "unverified app" warning aaye to login ke time
> **Advanced → Go to myai (unsafe)** dabakar aage badho — ye tumhara apna
> app hai, isliye theek hai.

## Step 4 — OAuth client ID banao (Desktop app)

1. **APIs & Services → Credentials → Create Credentials → OAuth client ID**.
2. Application type: **Desktop app**, naam: `myai-mac` → **Create**.
3. **Client ID** aur **Client Secret** dikhega — dono copy kar lo.

Redirect URL ke baare me: Desktop app type me Google loopback address
(`http://127.0.0.1:<port>/...`) khud allow karta hai, alag se kuch add nahi
karna padta. myai ye wala redirect use karega:

```
http://127.0.0.1:3877/oauth/youtube/callback
```

Agar tumne galti se **Web application** type bana liya hai, to uske
"Authorized redirect URIs" me upar wala exact URL add karna padega —
warna `redirect_uri_mismatch` error aayega. Behtar hai Desktop app hi banao.

## Step 5 — Client ID/Secret `.env` me daalo (kabhi commit nahi)

`~/myai/.env` kholo aur ye do line bharo:

```bash
YOUTUBE_CLIENT_ID=xxxxxxxxxxxx.apps.googleusercontent.com
YOUTUBE_CLIENT_SECRET=xxxxxxxxxxxx
```

- `.env` `.gitignore` me hai — GitHub par nahi jayegi. Phir bhi khud check
  kar lo: `git status` me `.env` dikhe to **commit mat karo**.
- Secret kisi ko bhejo mat, screenshot me mat dikhao. Galti se leak ho jaye
  to Credentials page se secret **reset** kar do aur `.env` update kar do.
- Token file (login ke baad banti hai, `data/` ke andar) bhi secret hai —
  wo bhi gitignore me hai.

## Step 6 — myai me connect karo

```bash
cd ~/myai
bash start.sh
```

Browser me http://127.0.0.1:3877/ kholo → **Queue** tab →
**Connect YouTube** (ya upload dabane par connect ka option aayega).

1. Google ki login screen khulegi — **channel wala account** chuno.
2. Permission screen par **Allow** karo.
3. Browser wapas `http://127.0.0.1:3877/oauth/youtube/callback` par aayega
   aur myai "Connected" dikhayega.
4. Ab Queue me video chuno → **Upload** — title, description (licence credit
   ke saath), tags `output/<video>/metadata.txt` se auto bhar jayenge.

Pehla upload hamesha **Private/Unlisted** karke check karo, phir Public karo —
title, captions, voice sab theek hai ya nahi, pehle khud dekho.

## Step 7 — Scheduled publish (publishAt)

Queue ka 1-1 ghante wala gap isi se kaam karega:

- Video **Private** upload hota hai, saath me `publishAt` time jata hai
  (jaise `2026-12-25T09:00:00+05:30` — IST offset ke saath).
- Us time par YouTube khud use Public kar deta hai. Mac band ho tab bhi
  publish hoga, kyunki video pehle hi YouTube par hai.
- Dhyaan do: `publishAt` sirf tab kaam karta hai jab privacy **Private** ho
  aur time **future** ka ho. Galat time doge to video private hi reh jayega.

## Quota — roz kitne upload?

- Free quota: **10,000 units/day** (Google Cloud project par).
- Ek video upload ≈ **1,600 units** → roz lagbhag **6 upload**.
- Title/description badalna, list dekhna — ye chhote kaam hain (50 units ke aas-paas).
- Quota roz **midnight Pacific Time** (America) par reset hota hai —
  India me ye subah ~12:30–1:30 baje ke aas-paas padta hai.
- Quota khatm ho to error aayega: `quotaExceeded`. Us din Studio se manual
  upload karo ya agle din ka intezaar karo. Zyada quota chahiye to Google
  Cloud me quota increase ki request kar sakte ho (free hai, time lagta hai).
- **Duplicate upload se bacho** — har upload quota khaata hai. Queue me
  jo video "uploaded" dikhe use dobara mat bhejo.

## Troubleshooting

| Problem | Wajah / ilaaj |
|---|---|
| `redirect_uri_mismatch` | Web-type client banaya hai. Ya Desktop app banao, ya redirect URI me exact `http://127.0.0.1:3877/oauth/youtube/callback` add karo. Port badla ho (`.env` me `PORT`) to URL bhi badlo. |
| `access_denied` / app blocked | Consent screen ke **Test users** me apna email add nahi hai. Add karo, ya app Publish karo. |
| "This app isn't verified" | Apna hi app hai — **Advanced → Go to myai** dabao. |
| Har 7 din me login expire | App Testing mode me hai. OAuth consent screen → **Publish App**. |
| `invalid_grant` / token expired | Token purana/revoke ho gaya. Queue tab se dobara **Connect YouTube** karo. Password badalne par bhi dobara connect karna pad sakta hai. |
| `quotaExceeded` | Aaj ke ~6 upload ho gaye. Kal try karo ya Studio se manual upload karo. |
| Galat channel par upload ho gaya | Connect ke time galat Google account chuna tha. https://myaccount.google.com/permissions se myai ki permission hatao, phir sahi account se dobara connect karo. Brand account hai to login screen par channel wala account hi chuno. |
| Video private hi reh gaya | `publishAt` past ka tha ya privacy Private nahi thi. Studio me jaakar schedule dobara set karo. |
| Upload beech me atka | Internet gaya hoga. Video queue me rahega — internet aane par dobara Upload dabao. Badi file me time lagega, Terminal band mat karo. |
| Client ID/Secret galat | `.env` me extra space ya purani value check karo. Badalne ke baad `bash start.sh` dobara chalao (Ctrl+C karke band, phir start). |

## Safety checklist

- [ ] `.env` git me nahi hai (`git status` se confirm)
- [ ] Token file (`data/` ke andar) git me nahi hai
- [ ] Client secret kisi chat/screenshot me nahi bheja
- [ ] Pehla upload Private/Unlisted karke khud dekha
- [ ] Har video me licence credit description me hai (myai auto jodta hai)

Tab tak jab tak OAuth set nahi hota: `output/` folder ki MP4 +
`metadata.txt` se YouTube Studio me manual/scheduled upload karo —
queue ka 1 ghante gap wahi follow karo.
