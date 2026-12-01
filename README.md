<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/icon-dark.svg">
    <img src=".github/readme/icon-light.svg" width="72" height="72" alt="">
  </picture>
</p>

<h1 align="center">Browser</h1>

<p align="center">
  Open a page with your agent and point to the part you mean.<br>
  A quark for <a href="https://mattermanipulation.com">Matter</a>: get it in Matter’s <b>Marketplace</b>.
</p>

<p align="center">
  <img src=".github/readme/agent-at-work.png" alt="Claude filling in a range request on Acme Rockets' Mission Control: Stage II S2-04, a static fire on 10 December at 10:00, its pointer in the notes, while the line over the page says Claude is working here, beside Take over">
</p>

Browse with sign-ins of your own, and let an agent work in a tab you can watch and take over. Mark a spot on a page and send it to a conversation with your notes.

## Sign in once, in Browser's own profiles

Sign in to sites in Browser. Its profiles keep their own sign-ins, separate from your everyday browser. Profiles also keep their own history: use **Default** or add another.

## Open and find pages

Use the sidebar or the top tab strip to switch tabs. Search from the address bar, or find a page again in **History**.

Browser takes Chrome's shortcuts before the page does. **⌘K** (**Ctrl+K** on Windows and Linux) opens Matter's search.

![Three Mission Control pages in the sidebar, with the Downlink page open: its figures, the frames per second on the primary and relay links, the receivers and the handoffs](screenshots/5-tabs.png)

## Point at the part you mean

Choose **Add notes**, then click a spot or drag across an area and write your note. In the tray, **Add to message** puts the notes and pictures into a conversation's message box. Add your own words and send. When there is one destination, the button names it.

On a site you are building on this computer, notes also include the component and its file and line when the development build provides them.

![Two numbered notes on Acme Rockets' Downlink page, one on the frames received and one on the largest frame, in a tray with Add to message for Matter's agent](screenshots/3-page-note.png)

## Watch an agent work

Agent tabs open in the background, marked with the agent's icon. Open one to watch: a coloured edge marks agent control, a pointer shows clicks, and the line under the address bar shows its latest action.

![The Range page in Claude's tab, its form filled in for a Stage II static fire, a coloured edge round the page and Typed into Notes for the range officer under the address bar](screenshots/1-agent-at-work.png)

## Take over

The working banner goes away two seconds after the last call. Click or type in the page to take over, including between calls. The agent waits until you press **Resume**. Its tabs stay open after it leaves, until you close them.

![The same form after the person took over: the line says You took over from Claude, the minutes changed to 120, and Resume waits at the right](screenshots/2-take-over.png)

## Say what an agent may do

In **Settings → Browser → Allowed actions**, choose whether agents may see your tabs, open and use pages, or download files. In **Asks before each change**, you're asked once for each action. In **Decides when to ask**, Browser asks for sites you haven't allowed yet. **Works on its own** uses sites you haven't blocked. Uploads always ask on a card naming the site, field and files.

**Not now** refuses site access once. If that site asks again before Matter restarts, the card offers **Block this site**. Saved answers are in Browser's settings, where you can change one or choose **Ask again** to forget it.

## Save a page or change its size

**More** has page size, pictures and picture in picture. **Mini player** floats the whole page. **Record the page** makes a silent video of up to a minute. **Stop**, or **Save** at the limit, saves it with your downloads.

**Page size** opens checked choices beside More. The size chip opens the same choices directly; **Custom…** asks for width and height.

![The Downlink page laid out at a phone's size, 390 by 844, its four figures in two rows over the chart and the receivers](screenshots/4-page-size.png)

Open **More** by its button, a right click there, or Menu or Shift+F10. Zoom and profiles open beside it. A tab’s right click or Menu or Shift+F10 offers **Close tab**. Web pages keep their own context actions.

## Open a page inside another quark

A Browser tab can sit beside a chat in Code. It keeps the same page as it moves between there and Browser's window, with back, forward, reload and its address. Choose **Open in Browser** to move it to the window.

## From another computer or a phone

With several computers connected, the sidebar lists each computer's tabs under its name, and the **+** at a computer's name opens a new tab on it. While a computer can't be reached its tabs stay listed, dimmed, as they last were.

A page at that computer's own `localhost`, such as a dev server, shows in Matter on your other computers too, live reload included, as your own view of it. It is a second copy of the page. What you do in it doesn't move the tab there, and what an agent does there doesn't move your view: where that tab has gone is said, and **Go there** takes the view to it. **Reload** opens the view anew at its address.

Your own tab, or one you took over, you move with the address bar, Back and Forward, and the view goes with it; an agent's keeps its address. Find, zoom, notes, pictures and recording aren't offered for the view, and what the tab waits for there is said in a line. If its server stops or that computer can't be reached, the view says why.

Any other page shows only in Matter on the computer that runs Browser. From another computer's Matter or a phone, its place says so, with **Open on this device**, which opens the address in this device's browser, without that computer's sign-ins. Back, Forward, Reload and the address bar still act on the page there. Tools that need the page in sight, and a download's Show in folder and Save…, are offered only on that computer.

## What your agent can do

- Read pages and work through forms in shared tabs.
- Open a site beside a coding thread.
- Download files when you allow it.
- Upload a file to a page, once you allow that file on that site each time.
