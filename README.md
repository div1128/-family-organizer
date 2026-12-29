# Family organizer

A private family board for a wall tablet and phones: daily tasks with streaks and stars, rewards,
a month/week calendar with Hijri dates, shared lists, reminders, a timer, and English/Arabic.

Each family gets its own private board. Families need an **invite code** to create a board, and
their devices join with the board's **family code**. Data is stored in Google Firebase (Firestore).

## Setup
1. **Firebase**: create a project → enable **Authentication → Anonymous** → create a **Firestore** database
   (production mode) → paste `firestore.rules` into the Rules tab and publish.
2. **Config**: in `index.html`, replace `window.FO_CONFIG = null;` with your Firebase web config object.
3. **Authorized domain**: Firebase → Authentication → Settings → Authorized domains → add `div1128.github.io`.
4. **Invites**: Firestore → collection `Invites` → one document per family, ID = the invite code
   (lowercase letters and numbers), with a `note` field. Each invite works once.

## Phone notifications
What is sent: timed tasks, event reminders, list reminders, the unfinished-tasks check-ins, prayer times (when "Prayer reminders" is on),
and, to parents, groceries waiting for approval and rewards the children claimed. Those two wait until 07:00 if they happen after 22:00.
Each phone gets its own person's reminders, plus those for everyone. An event can be for several people, and each of them is reminded.

1. **Web push key** (optional): Firebase's built-in key is used while `window.FO_VAPID` in `index.html` is empty. To use your own: Firebase → Project settings → Cloud Messaging → Web Push certificates → Generate key pair, and put the public key there.
2. **Server key**: Firebase → Project settings → Service accounts → Generate new private key. Paste the whole file into a GitHub repository
   secret named `FIREBASE_SERVICE_ACCOUNT` (Settings → Secrets and variables → Actions). Never put it anywhere else.
3. **Timer**: GitHub's own schedule can be hours late, so a free cron-job.org job starts the "Phone reminders" workflow every 5 minutes:
   `POST https://api.github.com/repos/div1128/-family-organizer/actions/workflows/reminders.yml/dispatches` with the body `{"ref":"main"}` and the headers
   `Authorization: Bearer <token>` and `Accept: application/vnd.github+json`. The token is a fine-grained GitHub token for this repository only, with only Actions: Read and write.
4. **Each phone**: open the board, choose who the screen is for, tap "Turn on phone notifications". On an iPhone, add the board to the Home Screen first and open it from there.

To check delivery, run the "Phone reminders" workflow by hand with the test box ticked: every signed-up phone gets a test notification.

Tests: `node --test push/test.mjs`

Until step 2 of the setup is done, the app runs in "this device only" mode (saved in the browser, no sync).

Never commit family backups or other family data to this repository – it is public.

## Changing the family code
If someone outside the family has the code, a parent can replace it: **👪 Family → Change the family code**, then the
parent PIN. The board moves to the new code with everything on it, and the old code stops opening it. Every other device
asks for the new link once and then keeps its own settings. This needs the current `firestore.rules` to be published.

## Also included
- **Prayer times** for UAE cities (or the device's location), calculated on the device, with optional reminders.
- **Photo slideshow** on the wall screen after a set idle time. Photos stay on that device only.
- **Install as an app**: `manifest.webmanifest`, icons and `sw.js` let browsers add it to the home screen, full screen, and keep working offline.
- **Colour themes**.
- **Grocery approval**: anyone can add groceries, but an item can only be ticked off once a parent approves it with the parent PIN. On the board, a parent ticking an item approves it too. Items added or changed later need approving again. Only a parent can set quantities; everyone else adds items by name.
- **Parent PIN** (lock mode): only a parent can change the board, and the same PIN approves the groceries. Set `PIN_ON` to `false` in `index.html` to ask for it only when approving groceries; saved PINs are kept.
