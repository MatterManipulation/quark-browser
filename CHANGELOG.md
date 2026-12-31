# Changes

## Unreleased

- On a phone Browser is a list of your tabs, each led by its site's icon, or a letter in the site's colour, with who works in each, and a page for each one. It says where the tab is open, shows its picture while Browser is on screen there, else its site's mark and why, and has **Open in this phone's browser**, **Copy address**, **Reload** (**Stop** while it loads) and **Close tab**. The bar at the foot is its address. **Take over**, your notes and what a page asks are there too. Closing a tab, there or anywhere else, returns to the list.
- When an agent’s script on a page never ends, or you stop it, Browser goes on. Before, every tab froze, yours too, until Browser restarted. The same for anything else a stuck page leaves unanswered.
- A page that never finishes loading (a picture that never answers) no longer holds an agent up for 15 seconds a step: it reads and acts on the page after a few seconds, once all it still waits for is a picture or the like, and is told it is still loading. A dropped connection, or a link that opens no page, no longer leaves a tab loading for good.
- In a new tab whose site doesn't answer, you can type another address or press Stop: the tab no longer waits for that site first.
- An agent types and clicks up to a second sooner in a tab behind another: the press no longer waits for that tab to draw its next frame. A click or a hover that opens an alert no longer freezes every tab either.
- An agent reading a long page no longer freezes it with each part it reads on to: it goes on in what it already read, so a page that changes itself meanwhile repeats and skips nothing.
- With many tabs open, what an agent does shows sooner on a phone or over a slow connection: Browser sends its windows only what changed. History no longer redraws while agents work.
- A download going on shows how far it has come: its ring and size stood still until it ended.
- A tab that loaded a lot (a feed of pictures, video) gives the memory back: Browser had Chromium keep up to about 100 MB of each page's downloads, unread. What a page posts is no longer copied to Browser either.
- A tab follows a page that changes its own address without loading again (most web apps): the address bar, title, Back, History and the tab restored after a restart name the page you are on, and an agent that goes back there no longer waits 15 seconds.
- An agent sees each item of a list or board whose items are plain elements that take clicks: when the list took clicks too, it saw only the whole list as one thing to click. A card's own star or tag is one to click as well.
- On a page where text or an animation changes by itself all the time (a clock, a counter, a progress bar), an agent's clicks and typing no longer take three seconds each. Its first action there still does, as does one after 20 seconds without any; else Browser waits only for what each one changed, and the answer still says the page was busy. A page that keeps adding or redrawing elements is waited for as before.
- A tab you can’t see rests, as in Chrome: an animated or busy page behind another tab, or in a minimized Browser, no longer runs at full speed. A tab an agent has worked in goes on as if you were looking at it, as before.
- A page that logs a lot stays light. Browser had everything it ever logged held in memory until the page went; now only its last 1,000 or so messages stay, as in Chrome. Logging from deep in its code costs it far less too.
- An agent that looks at a page whose dialog is open is told of the dialog at once, and can answer it. It used to wait until you answered it yourself.
- An agent can no longer reload a page that failed to load on a site you blocked for agents: the reload now asks about the site that failed, as going there does.
- An agent waiting for words to show or go sees it when the page does it by style (a spinner hidden, a dialog or a menu opened), instead of waiting out its whole time and failing.
- A page with a very long line (a log, a list of links run together, raw data) no longer holds up all of Browser while an agent reads it.
- On a page with more than 20,000 links and buttons, an agent can click what it was just shown; reading one no longer makes it lose what it knew of its other tabs either.
- **Back** is off on the first page of a tab, where it led to an empty white one.
- Your pages stay as you left them, with what you typed in them, while the window shows **History**. Every open page used to load again on coming back.
- **Back to Browser** from History shows the tab you left, not the first one.
- A new tab's address bar starts empty. It showed the address of the tab before.
- **Always allow** for one site no longer closes other agents' cards or stops what they are doing. Only a card asking about that same site closes, and its agent goes on without asking when it tries again.
- An agent whose card closed because you answered about its site elsewhere is told so, and to try again, not only that the page changed.
- A dropdown of many options (countries, time zones) takes one line of an agent's first look at a page, with how many it has, so the rest of the form is seen at once. The agent reads the options by asking for that dropdown.
- A page too large to read (a whole language specification on one page) no longer cuts Matter off from all its tabs until it restarts. The agent is told it is too large, and how to read a part.
- **open** and **navigate** answer with an app's page once it has drawn what it asked for, up to about a second later, where they answered with next to nothing. Any other page answers as soon as before.
- An agent reads a table's row and column headers with the rest of the page's words: in its first look, the page's text and what an action changed. Before, it saw the numbers without what they were of.
- An agent that gives a page a file is told which file went to which field, not that nothing on the page changed.
- An agent can use a checkbox, radio or file field that a page hides to draw its own: one at opacity 0 is listed, and a click on a checkbox or radio that something else covers lands on its label, never on a link or button in it.
- An agent can click a button, link or checkbox whose own `::before` or `::after` is drawn over it, as Bootstrap's stretched links and many styled checkboxes are; it was refused as covered.
- Agent actions settle faster on the backend clock (waiting for action-triggered XHR/Fetch up to 1 s and a quiet page instead of a fixed in-page timer), avoiding background-tab timer throttling and delayed-dialog stalls, while setup retries if a new tab's revision moves mid-attach and busy network/console pages no longer redraw unrelated UI.
- A page that swaps its views without loading again no longer grows in memory with each step an agent takes there, nor with each click of yours after an agent's: Browser lets go of what a step touched once it is over.
- Browser's skill tells an agent how to use Browser on another of your computers.
- A tab at another computer's `localhost` (a dev server an agent started there) shows where you sit, live reload included, as your own view of that page, where a card was. It and an agent's tab there don't move each other: where that tab goes is said, with **Go there**. **Reload** opens it anew. Where it can't load it says why, with **Try again**, and it comes back by itself once that computer does. A phone, and any other address, keep the card.
- With Browser on more than one computer, the sidebar lists each computer's tabs under its name, with a **+** that opens a new tab there. A computer that can't be reached keeps its tabs listed, dimmed. With one computer the list is as it was.
- **New tab** is off while the window's computer can't be reached, and says so.

- An agent’s click no longer misses because a banner came back and moved the page. Who works in the tab, what it did and **Take over** are beside the address instead of in a line over the page; a tab an agent works in behind yours is marked in the tab list alone.
- Click or type between calls to take over; agent recordings continue when Browser’s window closes.

- Matter asks once for Browser actions in **Asks before each change**. The card names the site, field and requested input, script or dialog answer. Browser keeps its site cards in **Decides when to ask**, and its card for each action of an agent outside Matter.
- `upload` is its own tool and always asks on a card naming the site, field and files. `act` no longer takes an upload.

- An agent can give a page's file field a file: you see a card naming the file and the site and allow it every time, whatever the agent's mode. The page gets exactly that file, and nothing if the page, the field or the file changed after you were asked.
- An agent can run its own script in a tab it opened and read its value. The tabs you opened, and other agents', are read, never run in.

- Keep up to 50 notes per tab, each added to a message as its own passage with its picture.

- Open **More** by its button, a right click there, or Menu or Shift+F10. Zoom and profiles open beside it. A tab’s right click or Menu or Shift+F10 offers **Close tab**. Web pages keep their own context actions. **Page size** opens checked choices beside More. The size chip opens the same choices directly; **Custom…** asks for width and height.

- The New tab command also works while typing with keys chosen in Settings.

- Approval lines keep long names and requested text from hiding the field, site or action that follows.
- Refusing a different numbered store format leaves its data untouched and adds no files when it was cleanly closed. A nonempty `-wal` is read by SQLite, which may rebuild its `-shm` index.

- Approvals name the site and action, using the last snapshot’s element names and the requested input, without address queries.
- Saved data from another format number is refused without conversion, with its data left as it is. For SQLite, an empty file or an unnumbered database with no schema objects at all starts as a new store. Remove the quark with **Also delete its data** selected, then install it again to start with empty data.

- An agent's click, hover, drag or typing aimed at an element whose input reached another element fails with what it reached (`WEB_LANDED_ELSEWHERE`), and which press it was, rather than answering that nothing changed; a press the element took is never told as a miss, whatever its handler does next.
- A note on a page zoomed in, or moved before it was kept, is of the part the person marked, and a development page's source for it is found there.
- A click by ref on a page laid out as a phone or tablet at a zoom other than 100% lands on its element; it used to land beside it, and Browser said nothing on the page changed. At phone size, with or without a viewport tag, zoomed in or not, the agent's pointer, a picture of one element and a note's area are where the page draws them.
- History's profile and notes' conversation choices use Matter's menus and stay inside the window.

- Browser has a compass icon and named toolbar icons. **New tab** sits beside the tab search; History and Sites use the same search field. Tab titles keep their space before site names.
- Held tabs survive restarts. Previews show the top of the page at the box’s width, with its address, without moving the live page or waking a sleeping tab. Open a pane to use it, with **Open in Browser** to return.
- Downloads choose an unused file name. Saving a download or recording finishes even if interrupted during the move, then removes its temporary copy.
- **General** settings lists the default profile, downloads folder and profile actions as rows; **Sites** lists saved site choices in the same format.
- **More** stays inside the window and scrolls in short windows.
