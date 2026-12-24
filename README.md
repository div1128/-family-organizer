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

Until step 2 is done, the app runs in "this device only" mode (saved in the browser, no sync).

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
- **Grocery approval**: anyone can add groceries, but in shopping mode an item can only be ticked off once a parent approves it with the parent PIN. Items added or changed later need approving again. Only a parent can set quantities; everyone else adds items by name.
- **Parent PIN** (lock mode): only a parent can change the board, and the same PIN approves the groceries. Set `PIN_ON` to `false` in `index.html` to ask for it only when approving groceries; saved PINs are kept.
