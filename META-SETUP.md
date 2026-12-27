# META-SETUP — myai se Facebook Page + Instagram Reel publish (free, paid API nahi)

myai tumhare **apne** Facebook Page aur Instagram par video/Reel publish
karega, Meta ki official Graph API se. Paisa nahi lagta, card nahi chahiye.
Lekin Meta ke rules YouTube se zyada sakht hain — pehle sachchai samajh lo,
phir setup karo. Video banana poora offline hai; sirf publish ke time
internet lagega.

> **Password myai ko kabhi nahi milta aur kabhi manga bhi nahi jayega.**
> Login hamesha Meta ki apni screen par hota hai. myai ko sirf ek **token**
> milta hai — token password jaisa hi secret hai, use kabhi chat/screenshot/
> GitHub me mat daalo. Token kabhi bhi cancel kar sakte ho.

---

## Pehle sachchai — 5 baatein jo sabse zyada atkaati hain

1. **Instagram personal account par API publish nahi hota.** IG account
   **Business ya Creator** hona chahiye aur ek **Facebook Page se linked**
   hona chahiye. Facebook par bhi profile par nahi, **Page** par publish
   hoga.
2. **Meta app banana padega** (developers.facebook.com, free). App jab tak
   **Development mode** me hai, sirf un accounts par chalega jo app me
   **role** rakhte hain (admin/developer/tester — matlab tum khud aur tumhare
   test accounts). Apne khud ke Page/IG ke liye aam taur par itna kaafi hai.
   **Doosron ke accounts** par publish karna hai to **App Review** (Advanced
   Access) lagega — neeche detail hai, ye dinon–hafton ka kaam hai.
3. **Instagram ko video ka public HTTPS URL chahiye.** Graph API local file
   upload nahi leti — Meta ka server internet se tumhari video download
   karke container banata hai. Localhost, XAMPP, ghar ka LAN IP (`192.168...`)
   **nahi chalega**. Facebook Page par local file seedha ja sakti hai.
4. **Instagram scheduling API me hai hi nahi.** Facebook par schedule
   server-side hota hai (10 minute – 30 din aage; Mac band ho tab bhi Meta
   time par publish karega). Instagram ke liye myai ka queue worker job hold
   karke time par publish karega — matlab **us time Mac/backend ON aur online
   rehna chahiye**. IG container pehle bana kar nahi rakh sakte, wo 24 ghante
   me expire ho jata hai.
5. **Har haal me caption pack fallback hai.** API set na ho / fail ho jaye to
   myai `output/caption-packs/` me video + `caption.txt` + `hashtags.txt` +
   `schedule.txt` bana deta hai — phone se manual upload, 1-ghante gap rule
   ke saath. Ye hamesha kaam karta hai, koi approval nahi chahiye.

---

## Step 1 — Account taiyaar karo (IG Business/Creator + Page link)

1. **Facebook Page** banao (agar nahi hai): facebook.com → Pages → Create.
   Tum us Page ke **admin** hone chahiye.
2. **Instagram ko professional karo:** IG app → Settings → Account type and
   tools → **Switch to professional account** → **Creator** ya **Business**
   chuno (dono chalenge; Creator aam taur par content ke liye theek hai).
3. **IG ko Page se link karo:** IG app → Edit profile → **Page** → apna
   Facebook Page chuno. Ya Facebook Page → Settings → Linked accounts →
   Instagram → connect karo. Dono taraf se ek hi Page linked hona chahiye.
4. Check: Page settings me Instagram dikhna chahiye, aur IG profile me Page
   ka naam. Link na ho to `discoverAccounts()` me Instagram `null` aayega.

> Dhyaan: jis Facebook account se login karoge, usi ke paas Page admin
> access hona chahiye. Page kisi aur ke Business Manager me hai to wahan se
> access lena padega (`business_management` permission tab kaam aati hai).

## Step 2 — Meta app banao

1. https://developers.facebook.com kholo, usi Facebook account se login karo
   jo Page ka admin hai. Developer account register karna pade to kar lo
   (free hai, phone/email verify hoga).
2. **My Apps → Create App**. Type/use-case me **Business** chuno (options
   samay ke saath badalte rehte hain; maksad hai Pages + Instagram Graph API
   access). App ka naam `myai` rakho, contact email apna do.
3. App dashboard me **Add Product** se ye jodo:
   - **Facebook Login** (token lene ke liye)
   - **Instagram** / Instagram Graph API product (jo naam dikhe)
4. **App Settings → Basic** me **App ID** aur **App Secret** milega. Dono
   `.env` me jayenge (Step 5). App Secret password jaisa hai — screenshot
   me kabhi mat dikhao.
5. App ko abhi **Development mode** me hi rakho. Apne account ke liye yahi
   kaafi hai; Live/App Review ki baat neeche hai.

### Permissions jo chahiye hongi

| Permission | Kyun |
|---|---|
| `pages_show_list` | Tumhare Pages ki list (`discoverAccounts`) |
| `pages_read_engagement` | Page/IG ki basic jaankari padhna |
| `pages_manage_posts` | Page par video publish/schedule karna |
| `instagram_basic` | Linked IG account ki jaankari |
| `instagram_content_publish` | IG Reel container + publish |
| `business_management` | Page/IG Business Manager ke under ho to |

Dev mode me ye permissions tumhare apne (app-role wale) account par bina
review ke mil jati hain. Doosre users ke liye har permission ka alag
**Advanced Access** review hota hai.

## Step 3 — Short-lived token lo, long-lived banao

Token do tarah ke hote hain, confuse mat hona:

- **User token** — tumhare Facebook account ka. Graph API Explorer se
  pehle **short-lived** (~1–2 ghante) milta hai, use exchange karke
  **long-lived** (~60 din) banate hain. Instagram publish isi se hota hai.
- **Page token** — Page ka apna token. Facebook Page par video isi se jata
  hai, user token se nahi. Long-lived user token se bana Page token aam
  taur par **expire nahi hota** (password/security change par invalid ho
  sakta hai).

Steps:

1. https://developers.facebook.com/tools/explorer kholo.
2. Upar apna app (`myai`) select karo → **Get Token → Get User Access Token**.
3. Upar wali table ki saari permissions tick karo → Continue → apne account
   se login/allow karo. Page/IG select karne ko kahe to apna Page + IG chuno.
4. Jo token mila wo **short-lived** hai. Use kahin save mat karo, seedha
   myai ko do — backend function `exchangeLongLivedToken(shortToken)`
   (UI me Meta connect wala option, ya parent integration se). Ye:
   - `META_APP_ID`/`META_APP_SECRET` se exchange karega,
   - long-lived token `data/meta-tokens.json` me save karega
     (gitignored, sirf tumhare user ke liye readable — chmod 600),
   - expiry date bata dega (~60 din).
5. **Refresh:** token expire hone se *pehle* wahi function current token ke
   saath dobara chalao, naye ~60 din mil jayenge. Expire ho gaya to Step 3
   dobara (Explorer se naya short token). `checkToken()` se kabhi bhi expiry
   + scopes check kar sakte ho (app ID/secret ho to `debug_token` se exact
   expiry milti hai).

> ⚠️ Token exchange ka URL browser me haath se mat banao — App Secret URL
> me aayega aur browser history/log me reh jayega. myai ka function hi use
> karo. Token kisi website par "check" karne ke liye paste mat karo.

## Step 4 — Page + Instagram ID nikalo, Page token save karo

1. Backend function `discoverAccounts()` chalao. Ye tumhare saare Pages aur
   har Page ka linked Instagram (numeric ID + username) dikhayega.
   - Page hi nahi dikha → `pages_show_list` permission tick nahi ki, ya
     login wala account Page admin nahi hai.
   - Instagram `null` → Step 1 ka link adhoora hai (IG professional + Page
     se linked, dono check karo).
2. Apna Page chuno → `getPageAccessToken(pageId)` chalao. Ye Page token +
   Page ID + Instagram ID `data/meta-tokens.json` me save kar dega.
3. Ab `status()` me Facebook aur Instagram dono `configured: true` dikhne
   chahiye. Token values status me kabhi nahi dikhti — sirf set hai ya nahi,
   kahan se aaya (file/env), aur expiry.

**Instagram User ID** username nahi hota — ek lambi numeric ID hoti hai jo
`discoverAccounts()` deta hai. Haath se guess mat karo.

## Step 5 — `.env` me exact variables

`~/myai/.env` me ye daalo (jo cheez `data/meta-tokens.json` me save ho gayi
hai, use `.env` me dobara daalna zaroori nahi — saved file pehle padhi jati
hai, env fallback hai):

```bash
META_APP_ID=1234567890123456
META_APP_SECRET=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
META_ACCESS_TOKEN=EAA...long-lived-user-token...
FACEBOOK_PAGE_ID=123456789012345
FACEBOOK_PAGE_ACCESS_TOKEN=EAA...page-token...
INSTAGRAM_USER_ID=17841400000000000
META_GRAPH_VERSION=v21.0
META_PUBLIC_VIDEO_BASE_URL=https://tumhari-site.example/videos
```

| Variable | Zaroori? | Note |
|---|---|---|
| `META_APP_ID` | Exchange + expiry check ke liye | App Settings → Basic |
| `META_APP_SECRET` | Exchange + expiry check ke liye | Password jaisa secret |
| `META_ACCESS_TOKEN` | Haan (ya saved file) | Long-lived **user** token |
| `FACEBOOK_PAGE_ID` | Haan (ya saved file) | Numeric Page ID |
| `FACEBOOK_PAGE_ACCESS_TOKEN` | Haan (ya saved file) | **Page** token, user token nahi |
| `INSTAGRAM_USER_ID` | Haan (ya saved file) | Numeric IG ID, username nahi |
| `META_GRAPH_VERSION` | Optional | Default `v21.0` |
| `META_PUBLIC_VIDEO_BASE_URL` | Optional | IG ke liye public video folder ka base URL (Step 6) |

- `.env` aur `data/meta-tokens.json` dono `.gitignore` me hain — phir bhi
  `git status` me dikhe to **commit mat karo**.
- `.env` badalne ke baad backend restart karo (`bash start.sh` dobara).
- Token leak ho jaye to: Facebook Settings → Business integrations se app
  hatao / App Secret reset karo, phir Step 3–4 dobara. Purana token turant
  bekaar ho jayega.

## Step 6 — Instagram ke liye public video URL (sabse bada jhanjhat)

IG container `video_url` mangta hai: ek **public HTTPS direct MP4 link**
jise Meta ka server bina login, bina cookie download kar sake. myai video
ko kahin auto-upload nahi karta — URL tumhe dena hai, ya
`META_PUBLIC_VIDEO_BASE_URL` set karke file wahan pehle se rakhni hai
(myai base URL + file naam jod dega).

Options, behtar se kam behtar:

1. **Apni website/hosting** (jaise apni site ka `public_html/videos/` folder):
   MP4 wahan upload karo, direct link do. Control tumhare paas, link stable.
   Dhyaan: file public hai — jiske paas link hai wo dekh sakta hai. Publish
   ke baad file hata sakte ho (Reel IG par copy ho chuki hoti hai).
2. **Object storage / CDN** (koi bhi S3-compatible public bucket): wahi
   baat, direct public link. Paid ho sakta hai — myai ka rule hai paid API
   nahi, to ye sirf tab jab pehle se hai.
3. **Tunnel** (Cloudflare Tunnel / ngrok jaisa): Mac ke local folder ko
   temporary public URL mil jata hai. **Warning:** publish ke poore time
   (container processing samet, kuch minute) Mac + tunnel ON rehna chahiye,
   URL har baar badal sakta hai, aur tunnel URL jiske paas gaya wo tumhare
   local folder tak pahuncha — sirf video folder expose karo, poora Mac
   nahi, kaam hote hi tunnel band karo.
4. **XAMPP / localhost / LAN IP: nahi chalega.** `http://localhost/...`,
   `http://192.168.1.x/...` Meta ke server ke liye exist hi nahi karte.
   Router port-forward karke ghar ka server internet par kholna risky hai —
   mat karo.

Google Drive / Dropbox ke "share" viewer link bhi aam taur par nahi chalte
(wo download page hai, direct MP4 nahi, beech me redirect/cookie aata hai).
Link browser ke incognito me kholo — bina login video seedha play/download
ho to hi chalega.

Public URL ka jugaad na ho to koi baat nahi: **caption pack** se phone se
manual upload karo. Facebook ke liye ye jhanjhat hai hi nahi — local file
resumable upload (4MB chunks) se seedha Page par jati hai.

### Video specs (API ke hisaab se)

- **Instagram Reel:** MP4/MOV (H.264 video, AAC audio best), 9:16 vertical
  recommended, 3 second – 15 minute, file 1GB se chhoti. Cover image
  `cover_url` bhi public HTTPS JPG hona chahiye. Caption max 2200 character
  (myai zyada ho to kaat kar bata dega).
- **Facebook Page video:** MP4 best. **9:16 vertical video Page par Reel
  surface par bhi dikhta hai** — alag Reels endpoint nahi hai, yahi upload
  hai. Custom thumbnail myai try karega; na lage to Meta Business Suite se
  manually laga sakte ho (publish isse rukta nahi).

## Scheduling — Facebook aur Instagram alag-alag hain

| | Facebook Page | Instagram Reel |
|---|---|---|
| Schedule kahan hota hai | Meta ke server par | myai queue worker me |
| Kitna aage | 10 minute – 30 din | Jitna queue hold kare |
| Mac band ho to | **Phir bhi publish hoga** | **Publish nahi hoga** — backend ON + online chahiye |
| Galat time doge to | Error milega (10 min se kam / 30 din se zyada) | Job hold rahega, time par try hoga |

IG ke liye container pehle bana kar schedule nahi kar sakte — container
24 ghante me expire ho jata hai. Isliye myai schedule time par hi container
banata hai. Us time internet/token theek na ho to job fail hoga aur caption
pack ban jayega — schedule wale din ek baar check kar lena.

## App Review — kab chahiye, kya lagega (honest)

- **Sirf apna Page/IG, tum app admin ho:** Development mode me kaam chalega.
  Review ki zaroorat nahi. Zyada tar personal use yahi hai.
- **Doosron ke accounts** (client, dost, public users) par publish karna hai
  ya app ko Live karna hai: har permission ke liye **Advanced Access** ka
  App Review lagega. Isme aam taur par chahiye:
  - **Privacy Policy ka public URL** (apni site par ek page; kya data lete
    ho, kyun, kaise delete hoga — sach likho, copy-paste template review me
    pakda jata hai),
  - **Data deletion** ka tareeka (callback URL ya instructions page),
  - App icon, category, sahi contact email,
  - Har permission ke liye **use-case description** — kyun chahiye, user ko
    kya fayda,
  - **Screencast** (screen recording) jisme dikhe: user login karta hai,
    permission deta hai, aur wo feature asal me chalta hai (Reel publish
    hote hue dikhana padega),
  - Reviewer ke liye test instructions / test account, taaki wo khud try
    kar sake.
  - Kabhi-kabhi **Business Verification** bhi mangte hain (business documents).
- Review me **dinon se hafte** lag sakte hain, rejection aam baat hai —
  wajah padh kar theek karke dobara bhejna padta hai. Koi guarantee nahi
  ki approve hoga, khaaskar sirf "apne liye automation" wala use case
  doosron ke accounts ke liye kamzor padta hai.
- **Review approve hue bina** app Live karne se doosre users ko permission
  screen par error milega — isliye jab tak review na ho, dev mode + apne
  accounts hi sahi raasta hai. Caption pack tab bhi hamesha hai.

## Rate limits

- **Instagram:** API se **24 ghante me max 100 posts** per account (rolling
  window). `checkInstagramPublishingLimit()` se current usage dekh sakte ho.
  Waise bhi myai ka **1-ghante gap rule** rakho — spam jaisa behaviour
  account ko restrict karwa sakta hai.
- **Graph API:** app/user level rate limits hain. Error code `4`, `17`,
  `32`, `613` aaye to samjho limit hit — kuch der ruko, retry loop mat chalao.
- Ek hi video baar-baar publish mat karo — duplicate content par Meta bhi
  rok sakta hai aur quota bhi khaata hai.

## Troubleshooting

| Problem / error | Wajah / ilaaj |
|---|---|
| Code `190` — token expired/invalid | Long-lived token expire (~60 din) ya password change. Step 3 dobara; aage se expire se pehle refresh karo. `checkToken()` expiry batayega. |
| Code `200` / `10` — permission | Permission tick nahi ki, ya dev mode me ye account app role me nahi hai, ya doosre ke account ke liye App Review nahi hai. |
| Code `100` — invalid parameter | ID galat, schedule time range ke bahar (10 min–30 din), ya `video_url` Meta fetch nahi kar paya (public/direct/HTTPS check karo). |
| `discoverAccounts` me Page nahi | Login wala account Page admin nahi, ya `pages_show_list` nahi di. Sahi account se Explorer token dobara lo. |
| Instagram `null` aaya | IG professional (Business/Creator) nahi hai ya Page se linked nahi hai — Step 1 dobara, dono taraf check karo. |
| Container `ERROR` | Video format/URL issue: MP4 H.264, public direct link, Reel specs. Link incognito me test karo. |
| Container `EXPIRED` | Container 24 ghante se purana hai. Naya publish chalao (naya container banega). |
| Container processing me atka | Badi file/slow host. `publishInstagramContainer(containerId)` se resume karo — 24 ghante ke andar. |
| Page par video nahi gaya, user token hai | Page video ke liye **Page token** chahiye — `getPageAccessToken(pageId)` chalao. |
| Schedule FB par fail | Time 10 minute se kam ya 30 din se zyada aage hai. Range me rakho ya abhi publish karo. |
| IG schedule time par publish nahi hua | Us time Mac/backend band ya offline tha. Queue check karo; caption pack bana hoga, manual upload karo. |
| Thumbnail nahi laga | Video processing/permission par atka hoga — publish ho gaya hai, thumbnail Business Suite se laga do. |
| Code `368` | Account temporarily blocked — Facebook/IG app se login karke Meta ki warning/checkpoint poora karo. |

## Safety checklist

- [ ] `.env` git me nahi hai (`git status` se confirm)
- [ ] `data/meta-tokens.json` git me nahi hai
- [ ] App Secret / token kisi chat/screenshot me nahi bheja
- [ ] Password kisi ko nahi diya — login sirf Meta ki screen par
- [ ] Pehla publish apne Page/IG par test karke khud dekha
- [ ] Public video URL wali file publish ke baad host se hatayi (agar private rakhni thi)
- [ ] AI visual/voice ho to platform par AI label on kiya, licence credit caption me hai

Tab tak jab tak Meta setup nahi hota: `output/caption-packs/` ka pack
phone par bhejo, caption copy-paste karo, 1-ghante gap rakho — kaam rukega
nahi, bas manual hoga.
