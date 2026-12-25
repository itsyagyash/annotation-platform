# Audio Annotation Platform — Setup Guide

## Zaruri cheezein
- Google Account (Drive + Sheets use hoga)
- Google Apps Script access

## Step 1: Google Apps Script Setup

1. https://script.google.com pe jao
2. **New Project** banao
3. `Code.gs` file ka content paste karo (jo is folder mai hai)
4. Upar **ADMIN_CODE** change karo apna secret code daalo
5. **Save** karo

## Step 2: Deploy as Web App

1. Apps Script mai **Deploy > New deployment** click karo
2. Type: **Web app**
3. Execute as: **Me**
4. Who has access: **Anyone**
5. **Deploy** karo
6. Jo URL mile woh copy karo (jaise `https://script.google.com/macros/s/ABC.../exec`)

## Step 3: Frontend Setup

1. `config.js` file khole
2. `API_URL` mai wo URL paste karo:
   ```js
   const API_URL = "https://script.google.com/macros/s/ABC.../exec";
   ```
3. Save karo

## Step 4: Host karo

### Option A: Netlify (sabse easy)
1. https://app.netlify.com pe jao
2. **Sites > Add new site > Deploy manually**
3. Teeno files (`index.html`, `config.js`, `app.js`) ek folder mai rakho
4. Folder ko drag-drop karo
5. URL mil jayega — woh link sabko share karo

### Option B: GitHub Pages (free)
1. GitHub pe naya repo banao
2. Teeno files upload karo
3. Settings > Pages > Branch: main > Save
4. URL mil jayega

### Option C: Local test
Browser mai `index.html` seedha kholo (sirf test ke liye — login/data kaam nahi karega bina API ke)

## Kaise use karna hai

### Admin
1. Login karo kisi bhi User ID se
2. Pehli baar admin banana hai toh:
   - Apps Script mai `Users` sheet khole
   - Apni row ka `role` column mai `admin` likho
3. Admin ban ke Users page se aur log add karo

### Annotator
1. Link kholo browser mai
2. Apna User ID daalo (pehli baar automatic account banega)
3. **Upload New** pe jao
4. RØDE Reporter se record kiye dono speaker ke WAV files upload karo
5. Conversation details bharo (Language, ID, Topic, Speaker info)
6. **Upload to Drive** karo
7. Auto annotate page pe jayega
8. Har segment ka:
   - Transcript likho (jaisa bola waisa)
   - Emotion select karo
   - Tags lagao [laugh] [cough] etc
9. Quality checklist sab tick karo
10. **Submit for Review**

### Reviewer
1. Login karo
2. Review queue mai conversations dikhenge
3. Audio download karke sunno
4. Transcript check karo
5. Approve ya Rework bhejo (comment ke saath)

## File Format Rules (default)
- 48 kHz sample rate
- 24-bit depth
- Mono (1 channel per file)
- 3-5 minute duration
- Max 40 second segments
- Auto cut target: 30-40 seconds

## Keyboard Shortcuts (Annotate page)
- **Ctrl+Space** = Play/pause current segment
- **C** = Cut at current position
- **Alt+1-8** = Emotion select (jab transcript box focused ho)

## Troubleshooting
- "Server setup nahi hua" = config.js mai API_URL daalo
- "Network error" = Internet check karo, Apps Script deploy check karo
- Upload fail = File size zyada hai ya Drive quota full
- Login nahi ho rha = Apps Script permissions check karo (Anyone access diya hai?)
