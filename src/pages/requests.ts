// What a page asks that Matter holds for Browser's answer: to use something
// (the camera, the clipboard), an HTTP sign-in, or another app for a link.
//
// The page's record lists every request Matter still holds; Matter ends each
// itself (`request-ended`) when its document goes or its deadline passes, so
// Browser keeps no clock for one. A request's card is up only while no agent
// drives the page: one asked while an agent drives waits, said over the page,
// until the person takes over. A card stands on the request and on who
// drives, never on the person's own clicks and keys in the page, which must
// not close what they are about to answer.
import type { WebAnswer, WebRequestOfPage } from "@matter/sdk";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { siteName, siteOf } from "../addresses.js";
import { logged } from "../failures.js";
import { usesOf } from "../model.js";
import { answersAllow, answersChanged, change, type Inner } from "./inner.js";
import type { Surface } from "./surface.js";

type Request<K extends WebRequestOfPage["kind"]> = Extract<WebRequestOfPage, { kind: K }>;

/** The person's answer about what a page may use: once, or kept for the site. */
const permission = (inner: Inner, surface: Surface, request: Request<"permission">) =>
  Effect.gen(function* () {
    const picked = yield* inner.quark
      .pick({
        title: `Let ${siteName(request.site)} use ${usesOf(request.permissions)}?`,
        rows: [{ label: "Site", value: request.site }],
        confirmLabel: "Allow once",
        alternative: { label: "Always allow" },
        declineLabel: "Block",
      })
      .pipe(Effect.catchTag("DECLINED", () => Effect.succeed("block" as const)));
    const allow = picked !== "block";
    // Always allow and Block are the site's answer from now on; a write that
    // fails leaves the site asked again, and this request answered as given.
    if (picked !== "confirm")
      yield* Effect.forEach(
        request.permissions,
        (each) => inner.grants.set(surface.profile.id, request.site, each, allow),
        { discard: true },
      ).pipe(
        Effect.andThen(allow ? answersAllow(inner) : answersChanged(inner)),
        Effect.catch((failure) =>
          Effect.logWarning("An answer about a site wasn't saved").pipe(
            Effect.annotateLogs({ problem: logged(failure) }),
          ),
        ),
      );
    return { kind: "permission", allow } satisfies WebAnswer;
  });

const externalApp = (inner: Inner, request: Request<"external-app">) =>
  inner.quark
    .confirm({
      title: "Open this link in another app?",
      rows: [{ label: "Link", value: request.url.slice(0, 300) }],
      confirmLabel: "Open",
      declineLabel: "Don't open",
    })
    .pipe(
      Effect.as(true),
      Effect.catchTag("DECLINED", () => Effect.succeed(false)),
      Effect.map((open) => ({ kind: "external-app", open }) satisfies WebAnswer),
    );

/** The person's user name and password for the site, or none when they cancel either. */
const signIn = (inner: Inner, request: Request<"sign-in">) =>
  Effect.gen(function* () {
    const rows = [{ label: "Site", value: request.url.slice(0, 300) }];
    const user = Redacted.value(
      yield* inner.quark.ask({
        title: `Sign in to ${request.realm || siteName(siteOf(request.url) ?? request.url)}?`,
        rows,
        confirmLabel: "Next",
        declineLabel: "Cancel",
        input: { label: "User name" },
      }),
    );
    if (!user) return { kind: "sign-in" } satisfies WebAnswer;
    const password = yield* inner.quark.ask({
      title: `Password for ${user}`,
      rows,
      confirmLabel: "Sign in",
      declineLabel: "Cancel",
      input: { label: "Password", secret: true },
    });
    return {
      kind: "sign-in",
      credentials: { user, password: Redacted.value(password) },
    } satisfies WebAnswer;
  }).pipe(
    Effect.catchTag("DECLINED", () => Effect.succeed({ kind: "sign-in" } satisfies WebAnswer)),
  );

/** The refusal a request gets when its card closed with no answer. */
const refusal = (request: WebRequestOfPage): WebAnswer =>
  request.kind === "permission"
    ? { kind: "permission", allow: false }
    : request.kind === "external-app"
      ? { kind: "external-app", open: false }
      : { kind: "sign-in" };

const forget = (surface: Surface, id: string) =>
  change(surface, (record) => ({
    ...record,
    asks: record.asks.filter((each) => each.id !== id),
  }));

/** One request's card, in its turn among Browser's own cards, and its answer to Matter. */
const card = (inner: Inner, surface: Surface, request: WebRequestOfPage) =>
  inner.ownCards
    .inTurn(
      Effect.suspend(
        (): Effect.Effect<WebAnswer, Effect.Error<ReturnType<typeof signIn>>> =>
          request.kind === "permission"
            ? permission(inner, surface, request)
            : request.kind === "external-app"
              ? externalApp(inner, request)
              : signIn(inner, request),
      ),
    )
    .pipe(
      // A card Matter closed unanswered, or couldn't show, refuses the page.
      Effect.catch((failure) =>
        Effect.logWarning("A page's request wasn't asked").pipe(
          Effect.annotateLogs({ problem: logged(failure) }),
          Effect.as(refusal(request)),
        ),
      ),
      Effect.flatMap((answer) => Effect.ignore(inner.core.answer(request.id, answer))),
      Effect.andThen(forget(surface, request.id)),
    );

/** Puts the page's waiting requests to the person while no agent drives it,
 * and closes their cards while one does. */
export const syncCards = (inner: Inner, surface: Surface) =>
  Effect.gen(function* () {
    const record = yield* SubscriptionRef.get(surface.record);
    if (record.driver.kind === "agent") return yield* FiberMap.clear(surface.cards);
    yield* Effect.forEach(
      record.asks,
      (request) =>
        FiberMap.run(surface.cards, request.id, card(inner, surface, request), {
          onlyIfMissing: true,
        }),
      { discard: true },
    );
  });

/** What the person already answered about everything a page asks to use
 * together: allowed only if every part was, refused if any was. */
const answered = (inner: Inner, surface: Surface, request: WebRequestOfPage) =>
  inner.grants.answers.pipe(
    Effect.map((answers) => {
      if (request.kind !== "permission") return undefined;
      const each = request.permissions.map((one) =>
        answers.get(surface.profile.id, request.site, one),
      );
      if (each.includes(false)) return false;
      return each.every((one) => one === true) ? true : undefined;
    }),
  );

/** A page's request: answered as the person already answered the site, else
 * put to them. */
export const asked = (inner: Inner, surface: Surface, request: WebRequestOfPage) =>
  Effect.gen(function* () {
    const allow = yield* answered(inner, surface, request);
    if (allow !== undefined)
      return yield* Effect.ignore(inner.core.answer(request.id, { kind: "permission", allow }));
    yield* change(surface, (record) => ({ ...record, asks: [...record.asks, request] }));
    yield* syncCards(inner, surface);
  });

/** Matter ended a request unanswered: its card closes, and a late answer goes nowhere. */
export const requestEnded = (inner: Inner, id: string) =>
  Ref.get(inner.surfaces).pipe(
    Effect.flatMap((surfaces) =>
      Effect.forEach(
        surfaces.values(),
        (surface) => Effect.andThen(FiberMap.remove(surface.cards, id), forget(surface, id)),
        { discard: true },
      ),
    ),
  );
