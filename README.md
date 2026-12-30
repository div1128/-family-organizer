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
3. **Timer**: GitHub's own schedule can be hours late, so a Windows PC starts the "Phone reminders" workflow every 5 minutes, and within about a minute of any change to the board.
   Double-click `push/family-reminders-timer.cmd` on the PC and follow it; open it again to change or remove the timer. It needs a fine-grained GitHub token for this repository only,
   with only Actions: Read and write, and the family link, to notice changes. Both stay encrypted on that PC. It works while the PC is on, awake and signed in. After a break, reminders
   from the last 3 hours are still sent; GitHub's schedule is the backup. Several timers can run together, because each run only sends what came due since the last one.
   Reminders with a time go out at that minute, because a run waits for anything due before the next one. One added less than about 2 minutes ahead can be a little late.
   The timer isn't needed while the online sender (next step) runs, but it can stay as a backup.
4. **Online sender** (no PC needed): a small program on Cloudflare's free plan looks at the boards at the start of every minute and sends what is due, so a reminder added a minute ahead is on time too.
   Create a free Cloudflare account (no card), make an API token there from the "Edit Cloudflare Workers" template, and save it as the repository secret `CLOUDFLARE_API_TOKEN`. Then run the "Online reminders" workflow once;
   it also updates the sender whenever `push/` changes on `main`. The server key from step 2 is copied to Cloudflare as a secret. While the online sender works, the "Phone reminders" workflow stands back and its log says so;
   if the online sender stops for 3 minutes, that workflow takes over. Both claim each stretch of time before sending, so nothing is sent twice. To stop it, delete the Worker `family-reminders` in Cloudflare and the secret.
5. **Each phone**: open the board, choose who the screen is for, tap "Turn on phone notifications". On an iPhone, add the board to the Home Screen first and open it from there.

To check delivery, run the "Phone reminders" workflow by hand with the test box ticked: every signed-up phone gets a test notification.

Tests: `node --test push/test.mjs push/online/test.mjs`

Until step 2 of the setup is done, the app runs in "this device only" mode (saved in the browser, no sync).

Never commit family backups or other family data to this repository – it is public.

## Changing the family code
If someone outside the family has the code, a parent can replace it: **👪 Family → Change the family code**, then the
parent PIN. The board moves to the new code with everything on it, and the old code stops opening it. Every other device
asks for the new link once and then keeps its own settings and notifications. On an iPhone, paste the link into the app on the
Home Screen. On the PC with the reminders timer, open the timer file again and type 2. This needs the current `firestore.rules` to be published.

## Also included
- **Prayer times** for UAE cities (or the device's location), calculated on the device, with optional reminders.
- **Install as an app**: `manifest.webmanifest`, icons and `sw.js` let browsers add it to the home screen, full screen, and keep working offline.
- **Colour themes**.
- **Cleaning rota**: a task can have steps, fall only in some weeks of the month (week 1 starts on the first Monday), or be "when needed" and switched on for the day. **Load from a file** adds a whole schedule after a preview; the format is described above `rotaRead` in `index.html`. Keep the files themselves out of this repository.
- **Steps one by one**: a task with "Tick each step on its own" (`"each":true` in the file) has a tick for every step, and is done when all of them are ticked.
- **Start date**: a task can start on a later day (edit it and set "Starts on"). It stays in the rota but is not due before that day.
- **Grocery approval**: anyone can add groceries, but an item can only be ticked off once a parent approves it with the parent PIN. On the board, a parent ticking an item approves it too. Items added or changed later need approving again. Only a parent can set quantities; everyone else adds items by name.
- **Parent PIN** (lock mode): only a parent can change the board, and the same PIN approves the groceries. Set `PIN_ON` to `false` in `index.html` to ask for it only when approving groceries; saved PINs are kept.
