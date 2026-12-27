# myai Extension — Permanent Install (bina F5 ke, apne purane project me)

Ab myai ko har baar F5 dabakar nahi chalana. Ek baar `myai.vsix` install kar lo,
phir **koi bhi purana project** kholo aur myai wahi kaam karega — coding agent
usi khule hue project folder ko apna project samjhega.

## Install — VS Code

1. `myai.vsix` file download karo.
2. VS Code kholo → left side **Extensions** icon (chaar dabbe wala) dabao.
3. Upar **...** (teen dot) → **Install from VSIX...** chuno.
4. `myai.vsix` file chuno → install ho jayega.
5. Apna **purana project folder** kholo (File → Open Folder).
6. `Cmd+Shift+P` dabao → likho **myai: Open Panel** → Enter.

## Install — Antigravity

Bilkul wahi tareeka: Extensions → **...** → **Install from VSIX...** →
`myai.vsix` chuno → purana project kholo → `Cmd+Shift+P` → **myai: Open Panel**.

## Backend chalu rakhna (ek baar samajh lo)

Extension sirf panel/command hai; asal kaam myai backend karta hai
(`http://127.0.0.1:3877`). Backend band ho to panel me laal box me
**▶️ Backend Start Karo** button dikhega — dabate hi backend khud start hoga.
Ya Desktop par **MyAI.command** double-click kar lo.

Backend folder khud dhoondha jata hai:
`/Applications/XAMPP/xamppfiles/htdocs/myai`, phir `~/myai`.
Tumhara myai kahin aur hai to Settings me path dalo:
`Cmd+,` → search **myai.backendPath** → apne myai folder ka path likho,
jaise `/Applications/XAMPP/xamppfiles/htdocs/myai`.

Server ka address badalna ho to setting **myai.backendUrl**
(default `http://127.0.0.1:3877`).

## Purane project me kaam kaise hoga

- Panel ke upar current project ka naam/path dikhega.
- **Coding Agent (Cmd+Alt+G)**, Design, Scaffold, Library Install, Code Review —
  pehle poochhega: **📂 Current project** ya **🆕 Naya project (myai ke andar)**.
  Current project chuno to files usi purane folder me lagengi,
  har badlav **diff + Approve** ke baad hi, command bhi approval ke baad hi.
- Inline Edit (`Cmd+Alt+E`), Code Chat (`Cmd+Alt+C`), Agent Mode (`Cmd+Alt+A`)
  khuli file/selection par wahi kaam karte hain.
- `.env`/secret file agent kabhi nahi likhega, khatarnak command block rahega.

## Update karna ho to

Naya `myai.vsix` phir se **Install from VSIX** kar do — purana apne aap
badal jayega. Tumhara data/models/output myai folder me hai, woh safe rahega.

## Dikkat aaye to

- **Panel khula par laal box hai** → Backend Start Karo dabao, 5-10 second ruko.
- **Backend folder nahi mila** → Settings me `myai.backendPath` sahi karo.
- **Command nahi mil raha** → VS Code/Antigravity band karke dobara kholo,
  Extensions me "myai" search karke dekho install hua hai ya nahi.
