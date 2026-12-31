// Browser's window: the tabs, the toolbar with the address bar and
// the agent that has the tab, and the page, with what Browser draws over
// it. The tabs are in one place: the sidebar, by profile, while it is out,
// and across the top while it is put away, which Matter's window remembers.
import { problemOf } from "@matter/sdk";
import type { PlaceProps } from "@matter/sdk/window";
import {
  useCall,
  useComputer,
  useHere,
  useLive,
  useMatterVariables,
  useNavigate,
  useOpen,
  useRead,
  useSetting,
  useWindowName,
} from "@matter/sdk/window";
import {
  ActionMenu,
  Button,
  ProblemNotice,
  SidebarLayout,
  Tooltip,
  useActionMenu,
  usePopover,
  useSidebar,
  WindowActions,
} from "@matter/ui";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { searchUrl, titleOf } from "../src/addresses.js";
import { ZOOM_STEPS } from "../src/model.js";
import { browserService, settings } from "../src/service.js";
import { type Shortcut, shortcutOf } from "../src/shortcuts.js";
import type { PageSize } from "../src/sizes.js";
import { noteDestinations, type PageMenu, type TabView } from "../src/view.js";
import { AddressBar } from "./AddressBar.js";
import { AgentChip, ViewLines } from "./AgentChip.js";
import { AnnotateLayer, NotesTray } from "./Annotate.js";
import { Downloads } from "./Downloads.js";
import { pictureName, profileTone, windowName, workingName, zoomStep } from "./format.js";
import { Icon } from "./icons.js";
import { useOnPhone } from "./Layout.js";
import { useAwayPlace } from "./LocalView.js";
import { moreGroups } from "./more-menu.js";
import { useNewTabField } from "./NewTabField.js";
import { Hung, OverPageContext } from "./over.js";
import { PageActions, pageMenuGroups } from "./PageMenu.js";
import { NARROW_TOOLBAR, PageTools, useNarrow } from "./PageTools.js";
import { PhoneTab } from "./PhoneTab.js";
import { recordingEndedWords } from "./Recording.js";
import { Sidebar } from "./Sidebar.js";
import { CustomSize, SizeChip, sizeGroups } from "./Sizes.js";
import {
  FindBar,
  PageDialog,
  PageState,
  PasskeyWaiting,
  PermissionWaiting,
  Stage,
} from "./Stage.js";
import { cardAway, TabCard } from "./TabCard.js";
import { TabStrip } from "./TabStrip.js";
import type { views } from "./views.js";
import { left, usePresent } from "./windows.js";

/** What failed, as the window says it. */
type Problem = ReturnType<typeof problemOf>;

const isLoading = (tab: TabView) => tab.state.state === "loading";

export function BrowsePlace({ params, client }: PlaceProps<typeof views, "browse">) {
  const navigate = useNavigate<typeof views>();
  const open = useOpen<typeof views>();
  // Away from Browser's computer its pages show only there: the tab is a card.
  const atComputer = useHere();
  // There the tab is a page of its own, over the list (`Layout`).
  const phone = useOnPhone();
  const { showList } = useSidebar();
  const { giveBack } = useNewTabField();
  const view = useLive(browserService.view);
  const [search] = useSetting(settings.search);
  const markNoteCall = useCall(browserService.markNote);
  const addNoteCall = useCall(browserService.addNote);
  const answerDialogCall = useCall(browserService.answerDialog);
  const arrangeCall = useCall(browserService.arrange);
  const cancelDownloadCall = useCall(browserService.cancelDownload);
  const closeCall = useCall(browserService.close);
  const controlCall = useCall(browserService.control);
  const editCall = useCall(browserService.edit);
  const editNoteCall = useCall(browserService.editNote);
  const exitFullscreenCall = useCall(browserService.exitFullscreen);
  const findCall = useCall(browserService.find);
  const goCall = useCall(browserService.go);
  const goTypedCall = useCall(browserService.goTyped);
  const stopFindCall = useCall(browserService.stopFind);
  const handoffCall = useCall(browserService.handoff);
  const historyCall = useCall(browserService.history);
  const openCall = useCall(browserService.open);
  const passkeyElsewhereCall = useCall(browserService.passkeyElsewhere);
  const removeDownloadCall = useCall(browserService.removeDownload);
  const removeNoteCall = useCall(browserService.removeNote);
  const reopenTabCall = useCall(browserService.reopenTab);
  const saveDownloadCall = useCall(browserService.saveDownload);
  const sentCall = useCall(browserService.sent);
  const themeCall = useCall(browserService.theme);
  const wakeCall = useCall(browserService.wake);
  const zoomCall = useCall(browserService.zoom);
  const resizeCall = useCall(browserService.resize);
  const savePictureCall = useCall(browserService.savePicture);
  const pictureInPictureCall = useCall(browserService.pictureInPicture);
  const inspectCall = useCall(browserService.inspect);
  const recordCall = useCall(browserService.record);
  const stopRecordingCall = useCall(browserService.stopRecording);
  // The recording the person stopped last, which the Downloads list opens on.
  const [kept, setKept] = useState<{ id: string; n: number }>();
  const fitCall = useCall(browserService.fit, { latest: true });
  const [problem, setProblem] = useState<Problem | undefined>();
  const [annotating, setAnnotating] = useState(false);
  const [finding, setFinding] = useState(false);
  const [findRequest, setFindRequest] = useState<
    { id: string } & ({ stop: true } | { text: string; forward: boolean; next: boolean })
  >();
  const dispatchedFind = useRef<typeof findRequest>(undefined);
  useEffect(() => {
    if (!findRequest || findCall.busy || stopFindCall.busy) return;
    if (dispatchedFind.current === findRequest) return;
    dispatchedFind.current = findRequest;
    if ("stop" in findRequest) void stopFindCall.run({ id: findRequest.id });
    else void findCall.run(findRequest);
  }, [findRequest, findCall.busy, findCall.run, stopFindCall.busy, stopFindCall.run]);
  const menu = useActionMenu();
  const [sizing, setSizing] = useState(false);
  const sizeAnchor = useRef<HTMLDivElement>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  // A new tab's bar is a new one: nothing typed for the tab before comes along.
  const [bar, setBar] = useState(0);
  const askAddress = () => {
    setBar((count) => count + 1);
    setFocusRequest((count) => count + 1);
  };
  const [pageFocus, setPageFocus] = useState<{ tab: string; n: number }>();
  const focusPage = (tab: string) => setPageFocus((was) => ({ tab, n: (was?.n ?? 0) + 1 }));
  const started = useRef(false);

  // Away, with none of Browser's windows on its computer drawing pages, a page
  // on its way loads nowhere until one opens there: nothing spins for it, and
  // its place says so. An agent's call opens that window itself. A phone's
  // page draws no spinner, and says it from the tab as it is.
  const waitsThere = !atComputer && !phone && view?.ready === true && view.windows === 0;
  const waiting = new Set(
    waitsThere ? (view?.tabs ?? []).filter(isLoading).map((tab) => tab.id) : [],
  );
  const tabs = (view?.tabs ?? []).map((tab) =>
    waiting.has(tab.id) ? { ...tab, state: { state: "ready" as const } } : tab,
  );
  const profiles = view?.profiles ?? [];
  const on = useComputer()?.on;
  // The tab in front closed elsewhere (an agent closed its own, another
  // window closed it): the window goes on to its neighbour at once, never by
  // way of another, whose page would load for it. On a phone a page is of the
  // tab picked alone, never of one beside it.
  const before = useRef<{ tabs: readonly TabView[]; front?: string }>({ tabs });
  const gone = goneFront(before.current.tabs, tabs, before.current.front);
  const picked = tabs.find((tab) => tab.id === params.tab);
  const front: TabView | undefined = phone
    ? picked
    : (picked ??
      tabs.find((tab) => tab.id === gone?.tab) ??
      tabs.find((tab) => tab.id === left.get(on)) ??
      tabs[0]);
  const awayPlace = useAwayPlace(phone ? undefined : front);
  // The page drawn is the person's own view: what the tab's page does there is no word of it.
  const { view: shownView } = awayPlace;
  const viewed = shownView !== undefined;
  // A view's own title is nobody's to say: its address names it. On a phone it
  // is the page's title alone: the page under it says the rest.
  useWindowName(
    phone
      ? front && titleOf(front.title, front.url)
      : workingName(
          front ? (viewed ? titleOf("", awayPlace.address) : windowName(front)) : "Browser",
          tabs,
        ),
  );

  // Whether the page of the tab in front shows in this window (Matter's word):
  // what happens in a page is this window's to act on only then.
  const [here, setHere] = useState(false);
  // The layer over the page, where what hangs from the toolbar is drawn.
  const [over, setOver] = useState<HTMLElement | null>(null);
  const moreAnchor = useRef<HTMLDivElement>(null);
  const sizingLayer = useRef<HTMLDivElement>(null);
  usePopover([sizingLayer, moreAnchor, sizeAnchor], !!sizing, () => setSizing(false));
  const toolbar = useRef<HTMLDivElement>(null);
  const narrow = useNarrow(toolbar, NARROW_TOOLBAR);
  const [pageMenu, setPageMenu] = useState<PageMenu>();
  useHeard(view?.menu, front?.id, here, setPageMenu);
  // A link in the page opened a tab in front: this window goes to it.
  useHeard(view?.opened, front?.id, here, ({ to }) => navigate("browse", { tab: to }));
  // As in Chrome, the menu goes with the page it was for.
  useEffect(() => setPageMenu(undefined), [front?.id, front?.visit]);
  const run = view?.started;
  const presentProblem = usePresent(run, true);
  const variables = useMatterVariables();
  // The windows' colour, which pictures of a page with no background of its own are taken over.
  const backdrop = /^#[0-9a-f]{6}$/i.test(variables["--matter-window"] ?? "")
    ? variables["--matter-window"]
    : undefined;
  const reportedTheme = useRef<string>(undefined);
  const themeKey = JSON.stringify([run, backdrop]);
  useEffect(() => {
    if (!backdrop || !run || themeCall.busy || reportedTheme.current === themeKey) return;
    reportedTheme.current = themeKey;
    void themeCall.run({ backdrop });
  }, [backdrop, run, themeKey, themeCall.busy, themeCall.run]);
  // A page's full screen is this window's only where it draws the page:
  // away, its tabs and toolbar stay, and a tab switched here ends nothing.
  const fullscreen = atComputer && front?.fullscreen === true;
  // As in Chrome, a page's full screen ends as the person leaves its tab.
  const inFullscreen = useRef<string>(undefined);
  useEffect(() => {
    const was = inFullscreen.current;
    // A tab closed meanwhile has no full screen left to end.
    if (was && was !== front?.id)
      void exitFullscreenCall.run({ id: was, press: false }).catch(() => undefined);
    inFullscreen.current = fullscreen ? front?.id : undefined;
  }, [front?.id, fullscreen, exitFullscreenCall.run]);
  // So does leaving every tab, for History.
  useEffect(
    () => () => {
      const id = inFullscreen.current;
      if (id) void exitFullscreenCall.run({ id, press: false }).catch(() => undefined);
    },
    [exitFullscreenCall.run],
  );

  const failed = useCallback((error: unknown) => {
    const problem = problemOf(error);
    if (problem.code !== "WEB_LOAD_FAILED") setProblem(problem);
  }, []);
  const show = (id: string) => {
    if (id !== params.tab) navigate("browse", { tab: id });
  };
  // Matter's record of the window goes on too, unless it names a tab that is
  // there, or one just opened that hasn't come yet. On a phone it returns to
  // the list, closed here or elsewhere.
  const seen = useRef(new Set<string>());
  useEffect(() => {
    before.current = { tabs, front: front?.id };
    for (const tab of tabs) seen.current.add(tab.id);
    const closed =
      !params.tab || (seen.current.has(params.tab) && !tabs.some((tab) => tab.id === params.tab));
    if (!gone || !closed) return;
    if (phone) showList();
    else navigate("browse", gone);
  });

  const openTab = async (input: { profile?: string; url?: string; text?: string } = {}) => {
    setProblem(undefined);
    try {
      const opened = await openCall.run(input);
      if (!opened.ok) return opened.reason === "busy" ? undefined : giveBack();
      const { id } = opened.value;
      navigate("browse", { tab: id });
      if (!input.url && !input.text) askAddress();
    } catch (error) {
      failed(error);
    }
  };

  // Opened with no tab at all: a new one to start with, as a browser opens,
  // unless the place asks for one itself, or its list shows first (a phone).
  const tabsRead = view?.ready;
  const startWithTab = useEffectEvent(() => {
    if (tabs.length === 0 && !params.new && !phone) void openTab();
  });
  useEffect(() => {
    if (!tabsRead || started.current) return;
    started.current = true;
    startWithTab();
  }, [tabsRead]);
  useNewTabAsked(params.new, !!tabsRead, () => void openTab());

  // A restored tab makes its page as it comes into view, which on a phone it can't.
  const frontId = front?.id;
  useEffect(() => {
    if (frontId) left.set(on, frontId);
  }, [on, frontId]);
  const asleep = front?.state.state === "asleep" && front.url !== "about:blank";
  useEffect(() => {
    if (frontId && asleep && !viewed && !phone) void wakeCall.run({ id: frontId }).catch(failed);
  }, [frontId, asleep, viewed, phone, wakeCall.run, failed]);

  // Leaving a tab ends what was being done over it.
  useEffect(() => {
    setFinding(false);
    setProblem(undefined);
  }, [front?.id]);

  // A new tab's start shows the profile's recent pages.
  const blank = front?.url === "about:blank";
  const frontProfile = front?.profile;
  const recent = useRead(
    browserService.pages,
    blank && frontProfile ? { profile: frontProfile, query: "" } : undefined,
  );

  const close = async (id: string) => {
    const after = afterClosing(tabs, id, front?.id);
    try {
      if (!(await closeCall.run({ id })).ok || phone) return;
      if (after.show) {
        navigate("browse", { tab: after.show });
        focusPage(after.show);
      } else if (after.address) {
        navigate("browse", {});
        askAddress();
      }
    } catch (error) {
      failed(error);
    }
  };

  const call = (work: Promise<unknown>) => void work.catch(failed);
  const reload = () => {
    if (viewed) awayPlace.reload();
    else if (front) call(historyCall.run({ id: front.id, go: "reload", press: true }));
  };
  /** Back or Forward in the tab's page, the person's own view of it with it. */
  const moveBy = (way: "back" | "forward") => {
    if (!front) return;
    awayPlace.follow();
    call(historyCall.run({ id: front.id, go: way, press: true }));
  };
  const zoom = (factor: number) => front && call(zoomCall.run({ id: front.id, factor }));
  /** The page as it is drawn now, saved where the person chooses. */
  const savePicture = async (tab: TabView) => {
    const path = await client
      .pickSaveFile({
        title: "Save a picture of the page",
        suggestedName: pictureName(tab, new Date()),
      })
      .catch(failed);
    if (path) call(savePictureCall.run({ id: tab.id, path }));
  };
  const resize = (size: PageSize | undefined) =>
    front && call(resizeCall.run({ id: front.id, size: size ?? null }));
  const tone = front ? profileTone(profiles, front.profile) : undefined;
  const profileName = profiles.find((profile) => profile.id === front?.profile)?.name;
  const named = profiles.filter((profile) => !profile.default);

  // Browser's shortcuts: pressed in a page, Matter hands them to Browser,
  // which hands them to the window showing that tab; pressed here, they are
  // this window's at once.
  const perform = (shortcut: Shortcut) => {
    switch (shortcut) {
      case "address":
        return setFocusRequest((count) => count + 1);
      case "new-tab":
        return void openTab(front ? { profile: front.profile } : {});
      case "reopen-tab":
        return void reopenTabCall.run({}).then((opened) => {
          if (!opened.ok) return;
          const { id } = opened.value;
          show(id);
          focusPage(id);
        }, failed);
      case "close-tab":
        return front && void close(front.id);
      case "reload":
        return reload();
      case "back":
      case "forward":
        return moveBy(shortcut);
      case "find":
        return front?.handle && setFinding(true);
      case "zoom-in":
        return front && zoom(zoomStep(ZOOM_STEPS, front.zoom, 1));
      case "zoom-out":
        return front && zoom(zoomStep(ZOOM_STEPS, front.zoom, -1));
      case "zoom-reset":
        return zoom(1);
    }
  };
  useHeard(view?.pressed, front?.id, here, ({ shortcut }) => perform(shortcut));
  const onKeyDown = (event: React.KeyboardEvent) => {
    const shortcut = shortcutOf(
      {
        key: event.key,
        meta: event.metaKey,
        ctrl: event.ctrlKey,
        alt: event.altKey,
        shift: event.shiftKey,
      },
      PLATFORM,
    );
    // Away, a key for the page in sight (Find, zoom) is left alone, as More
    // leaves those out: there is no page here for it.
    if (!shortcut || (!atComputer && PAGE_IN_SIGHT.has(shortcut))) return;
    if (shownView?.agents && (shortcut === "back" || shortcut === "forward")) return;
    event.preventDefault();
    event.stopPropagation();
    perform(shortcut);
  };

  const tools = {
    annotating,
    busy: {
      record: recordCall.busy || stopRecordingCall.busy,
      inspect: inspectCall.busy,
    },
    on: {
      record: () => front && call(recordCall.run({ id: front.id })),
      stop: () =>
        front &&
        call(
          stopRecordingCall.run({ id: front.id }).then((stopped) => {
            if (stopped.ok) setKept((was) => ({ id: stopped.value.id, n: (was?.n ?? 0) + 1 }));
          }),
        ),
      inspect: () => front && call(inspectCall.run({ id: front.id, open: !front.inspector })),
      annotate: () => setAnnotating((was) => !was),
    },
  };
  const sizes = sizeGroups(front?.size, resize, () => setSizing(true));
  const menuGroups = moreGroups({
    here: atComputer,
    narrow,
    tools: { tab: front, ...tools },
    named,
    front,
    sizes,
    act: {
      openTab: (profile) => void openTab(profile ? { profile } : undefined),
      find: () => setFinding(true),
      zoom,
      pictureInPicture: () => front && call(pictureInPictureCall.run({ id: front.id })),
      mini: () => front && open("mini", { tab: front.id }, { mini: true }),
      savePicture: () => front && void savePicture(front),
      settings: () => client.openSettings("browser"),
    },
  });

  const sidebar = (
    <Sidebar
      tabs={tabs}
      profiles={profiles}
      front={front?.id}
      onPick={show}
      onClose={(id) => void close(id)}
      onNew={() => void openTab(front ? { profile: front.profile } : {})}
    />
  );
  const loading = !viewed && front?.state.state === "loading";
  const asked = [
    markNoteCall.problem,
    addNoteCall.problem,
    answerDialogCall.problem,
    arrangeCall.problem,
    cancelDownloadCall.problem,
    closeCall.problem,
    controlCall.problem,
    presentProblem,
    editCall.problem,
    editNoteCall.problem,
    exitFullscreenCall.problem,
    findCall.problem,
    goCall.problem,
    goTypedCall.problem,
    stopFindCall.problem,
    handoffCall.problem,
    historyCall.problem,
    openCall.problem,
    passkeyElsewhereCall.problem,
    removeDownloadCall.problem,
    removeNoteCall.problem,
    reopenTabCall.problem,
    saveDownloadCall.problem,
    savePictureCall.problem,
    pictureInPictureCall.problem,
    inspectCall.problem,
    recordCall.problem,
    stopRecordingCall.problem,
    resizeCall.problem,
    sentCall.problem,
    themeCall.problem,
    wakeCall.problem,
    zoomCall.problem,
  ].find((failure) => failure && failure.code !== "WEB_LOAD_FAILED");
  const notes = front && (
    <NotesTray
      key={front.id}
      tab={front}
      conversations={noteDestinations(front, view.agents)}
      onEdit={(note, comment) => call(editNoteCall.run({ id: front.id, note, comment }))}
      onRemove={(note) => call(removeNoteCall.run({ id: front.id, note }))}
      onSend={async (to) => {
        const tabId = front.id;
        const handed = await handoffCall.run({ id: tabId });
        if (!handed.ok) return;
        const handoff = handed.value;
        await client.handToDraft({
          to,
          items: handoff.items,
          images: handoff.images.map((image) => ({
            name: image.name,
            bytes: bytesOf(image.png),
          })),
        });
        if (!(await sentCall.run({ id: tabId, notes: handoff.notes })).ok) return;
        setAnnotating(false);
      }}
    />
  );
  const showHistory = () => navigate("history", frontProfile ? { profile: frontProfile } : {});

  if (phone)
    return (
      <PhoneTab
        view={view}
        tab={front}
        client={client}
        problem={asked ?? problem}
        notes={notes}
        onOpen={(to) => void openTab(to)}
        onShow={show}
        onClose={(id) => void close(id)}
        onHistory={showHistory}
      />
    );

  return (
    <SidebarLayout sidebar={sidebar} width={230}>
      <WindowActions
        actions={[
          {
            label: "Show history",
            icon: "history",
            onSelect: showHistory,
          },
        ]}
      />
      <div
        className="browser-main"
        data-fullscreen={fullscreen ? "" : undefined}
        onKeyDownCapture={onKeyDown}
      >
        <OverPageContext.Provider value={over}>
          <TabsAcross
            tabs={tabs}
            profiles={profiles}
            front={front?.id}
            onPick={show}
            onClose={(id) => void close(id)}
            onMove={(id, before) => {
              const order = tabs.map((tab) => tab.id).filter((each) => each !== id);
              const at = before ? order.indexOf(before) : order.length;
              order.splice(at < 0 ? order.length : at, 0, id);
              call(arrangeCall.run({ order }));
            }}
            onNew={() => void openTab(front ? { profile: front.profile } : {})}
          />
          <div className="browser-toolbar" ref={toolbar}>
            <Tooltip label="Back">
              <Button
                type="button"
                aria-label="Back"
                title="Back"
                disabled={!front?.back || shownView?.agents}
                onClick={() => moveBy("back")}
                icon={<Icon name="back" size={18} />}
              />
            </Tooltip>
            <Tooltip label="Forward">
              <Button
                type="button"
                aria-label="Forward"
                title="Forward"
                disabled={!front?.forward || shownView?.agents}
                onClick={() => moveBy("forward")}
                icon={<Icon name="forward" size={18} />}
              />
            </Tooltip>
            <Tooltip label={loading ? "Stop loading" : "Reload"}>
              <Button
                type="button"
                aria-label={loading ? "Stop loading" : "Reload"}
                title={loading ? "Stop loading" : "Reload"}
                disabled={!front || blank}
                onClick={() =>
                  loading && front
                    ? call(historyCall.run({ id: front.id, go: "stop", press: true }))
                    : reload()
                }
                icon={<Icon name={loading ? "stop" : "reload"} size={loading ? 15 : 17} />}
              />
            </Tooltip>
            <AddressBar
              key={bar}
              url={blank || !front ? "" : viewed ? awayPlace.address : front.url}
              engine={search}
              focusRequest={focusRequest}
              profile={frontProfile}
              fixed={shownView?.agents === true}
              onGo={(to) => {
                // As in Chrome, the page takes the keys once the person goes somewhere.
                if (front) {
                  awayPlace.follow();
                  call(
                    "text" in to
                      ? goTypedCall.run({ id: front.id, text: to.text, press: true })
                      : goCall.run({ id: front.id, url: to.url, press: true }),
                  );
                  focusPage(front.id);
                } else
                  openCall.run(to).then((opened) => {
                    if (!opened.ok) return;
                    const { id } = opened.value;
                    show(id);
                    focusPage(id);
                  }, failed);
              }}
              onSwitch={show}
              chip={
                tone && tone.kind !== "default" ? (
                  <span
                    className="browser-profile-chip"
                    data-hue={tone.hue}
                    title={`In the ${profileName} profile`}
                  >
                    <span className="browser-profile-dot" />
                    {profileName}
                  </span>
                ) : undefined
              }
            />
            {front && (
              <AgentChip
                // Made anew, so its log closes, for another tab and as the page fills the window.
                key={fullscreen ? "fullscreen" : front.id}
                tab={front}
                view={shownView}
                narrow={narrow}
                onTakeOver={() => call(controlCall.run({ id: front.id, change: "take" }))}
                onResume={() => call(controlCall.run({ id: front.id, change: "resume" }))}
              />
            )}
            {atComputer && (front?.size || front?.sizeUnsure) && (
              <SizeChip size={front.size} anchor={sizeAnchor} groups={sizes} />
            )}
            {atComputer && front && front.zoom !== 1 && (
              <button
                type="button"
                className="browser-zoom"
                title="Back to actual size"
                aria-label={`Zoomed to ${Math.round(front.zoom * 100)}%. Back to actual size`}
                onClick={() => zoom(1)}
              >
                {Math.round(front.zoom * 100)}%
              </button>
            )}
            <PageTools tab={front} narrow={narrow} {...tools} />
            <Downloads
              downloads={view.downloads}
              kept={kept}
              client={client}
              onRemove={(id) => call(removeDownloadCall.run({ id }))}
              onCancel={(id) => call(cancelDownloadCall.run({ id }))}
              onSave={(id, path) => call(saveDownloadCall.run({ id, path }))}
              onFailed={failed}
            />
            <div {...menu.target} className="browser-popover-anchor" ref={moreAnchor}>
              <Tooltip label="More">
                <Button
                  type="button"
                  className="browser-tool-active"
                  aria-label="More"
                  {...menu.button}
                  variant="ghost"
                  active={menu.open}
                  icon={<Icon name="more" size={18} />}
                />
              </Tooltip>
              {sizing && front && (
                <Hung anchor={front.size || front.sizeUnsure ? sizeAnchor : moreAnchor} span="end">
                  <div ref={sizingLayer}>
                    <CustomSize
                      size={front.size}
                      anchor={front.size || front.sizeUnsure ? sizeAnchor : moreAnchor}
                      onPick={(size) => {
                        setSizing(false);
                        resize(size);
                      }}
                      onClose={() => setSizing(false)}
                    />
                  </div>
                </Hung>
              )}
              <ActionMenu menu={menu} label="More" groups={menuGroups} />
            </div>
          </div>
        </OverPageContext.Provider>
        {front && shownView && <ViewLines tab={front} view={shownView} />}
        <ProblemNotice problem={asked} />
        {problem && <ProblemNotice className="browser-problem" problem={problem} />}
        {front?.recordingEnded && (
          <ProblemNotice
            className="browser-problem"
            problem={{ message: recordingEndedWords(front.recordingEnded) }}
          />
        )}
        <Stage
          tabs={tabs}
          front={front}
          loading={loading}
          focusPage={pageFocus}
          onOver={setOver}
          onHere={setHere}
          onFit={(id, fit) => call(fitCall.run({ id, fit }))}
        >
          {front && (
            <>
              {/* Away, a start or a failure is still the tab's own to show, with its
                  recovery, which acts there; a page only its computer draws is the card. */}
              {awayPlace.page(
                atComputer || !cardAway(front) ? (
                  <PageState
                    tab={front}
                    recent={recent.kind === "ready" ? recent.value.pages.slice(0, 8) : undefined}
                    onReload={(press) =>
                      call(historyCall.run({ id: front.id, go: "reload", press }))
                    }
                    onOpen={(url, press) => call(goCall.run({ id: front.id, url, press }))}
                  />
                ) : (
                  <TabCard tab={front} client={client} waits={waiting.has(front.id)} />
                ),
              )}
              {atComputer && front.handle && (
                <AnnotateLayer
                  tab={front}
                  on={annotating}
                  onMark={async (area) => {
                    const marked = await markNoteCall.run({ id: front.id, area });
                    return marked.ok ? marked.value : undefined;
                  }}
                  onAdd={async (comment, { area, at }, visit) => {
                    return (await addNoteCall.run({ id: front.id, comment, area, at, visit })).ok;
                  }}
                  onLeave={() => setAnnotating(false)}
                />
              )}
              {pageMenu && (
                <PageActions
                  request={pageMenu}
                  groups={pageMenuGroups(pageMenu, front, search, {
                    open: (url) =>
                      call(openCall.run({ url, profile: front.profile, opener: front.id })),
                    copy: (text) => void navigator.clipboard.writeText(text).catch(failed),
                    search: (text) =>
                      void openTab({
                        url: searchUrl(search, text),
                        profile: front.profile,
                      }),
                    edit: (edit) => call(editCall.run({ id: front.id, edit, press: true })),
                    go: (go) => call(historyCall.run({ id: front.id, go, press: true })),
                  })}
                  close={() => setPageMenu(undefined)}
                />
              )}
              {/* The tab's page asks there, never the view drawn here. */}
              {!viewed && (
                <>
                  <PermissionWaiting tab={front} />
                  <PasskeyWaiting
                    tab={front}
                    onElsewhere={() =>
                      call(passkeyElsewhereCall.run({ id: front.id, press: true }))
                    }
                  />
                </>
              )}
              {atComputer && finding && front.handle && (
                <FindBar
                  tab={front}
                  onFind={(text, forward, next) =>
                    setFindRequest({ id: front.id, text, forward, next })
                  }
                  onClose={() => {
                    setFinding(false);
                    setFindRequest({ id: front.id, stop: true });
                  }}
                />
              )}
              {!viewed && (
                <PageDialog
                  tab={front}
                  onAnswer={(accept, text) =>
                    call(
                      answerDialogCall.run({
                        id: front.id,
                        accept,
                        ...(text !== undefined ? { text } : {}),
                        press: true,
                      }),
                    )
                  }
                />
              )}
              {notes}
            </>
          )}
        </Stage>
      </div>
    </SidebarLayout>
  );
}

/** A base64 picture's bytes, as Matter takes attachments. */
function bytesOf(base64: string): Uint8Array {
  const text = atob(base64);
  const bytes = new Uint8Array(text.length);
  for (let at = 0; at < text.length; at++) bytes[at] = text.charCodeAt(at);
  return bytes;
}

/** Where the person goes once a tab closes: the page of the tab beside the
 * one in front that closed, the address bar once none is left, or nowhere new
 * when a tab behind the front one closed. */
export function afterClosing(
  tabs: readonly { id: string }[],
  closing: string,
  front: string | undefined,
): { show?: string; address?: true } {
  if (closing !== front) return {};
  const at = tabs.findIndex((tab) => tab.id === closing);
  const next = tabs[at + 1] ?? tabs[at - 1];
  return next && next.id !== closing ? { show: next.id } : { address: true };
}

/** Where a window goes when the tab it named closed elsewhere: the tab
 * after it in the list it had, or before, as closing it here goes; nowhere
 * new while it is still there, or was never seen (a tab just opened, whose
 * view hasn't come yet). */
export function goneFront(
  before: readonly { id: string }[],
  now: readonly { id: string }[],
  shown: string | undefined,
): { tab?: string } | undefined {
  if (!shown || now.some((tab) => tab.id === shown)) return undefined;
  const at = before.findIndex((tab) => tab.id === shown);
  if (at < 0) return undefined;
  const there = (tab: { id: string } | undefined) => tab && now.some((one) => one.id === tab.id);
  const next = before.slice(at + 1).find(there) ?? before.slice(0, at).reverse().find(there);
  return next ? { tab: next.id } : {};
}

/** Opens a new tab once the window has its tabs, when its place asks for
 * one, as the palette's New tab does: once per ask, as showing the new tab
 * ends it. */
export function useNewTabAsked(asked: boolean | undefined, ready: boolean, open: () => void) {
  const done = useRef(false);
  const opening = useEffectEvent(open);
  useEffect(() => {
    if (!asked) {
      done.current = false;
      return;
    }
    if (!ready || done.current) return;
    done.current = true;
    opening();
  }, [asked, ready]);
}

/** The platform's name as Node gives it, for which key is the command key. */
const PLATFORM = /Mac/.test(globalThis.navigator?.platform ?? "") ? "darwin" : "other";

/** Shortcuts that need the page in sight: where it isn't drawn, they aren't taken. */
const PAGE_IN_SIGHT: ReadonlySet<Shortcut> = new Set(["find", "zoom-in", "zoom-out", "zoom-reset"]);

/** Acts on what happened in a tab's page (a shortcut pressed, a right-click)
 * when it happens, in the window that shows that page (`here`) with that tab
 * in front. Each is taken once whether or not this window acts on it: a page
 * that comes to show here later doesn't bring back what was pressed before. */
export function useHeard<Heard extends { tab: string; n: number }>(
  heard: Heard | undefined,
  front: string | undefined,
  here: boolean,
  act: (heard: Heard) => void,
) {
  const done = useRef(0);
  const hear = useEffectEvent(() => {
    if (!heard || heard.n === done.current) return;
    done.current = heard.n;
    if (heard.tab === front && here) act(heard);
  });
  useEffect(() => hear(), [heard?.n]);
}

/** The tabs across the top, while the sidebar isn't drawn whole (put away,
 * a rail, or a drawer that is shut): read inside the layout, which says so. */
function TabsAcross(props: React.ComponentProps<typeof TabStrip>) {
  return useSidebar().collapsed ? <TabStrip {...props} /> : null;
}
