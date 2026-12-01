// The person's answers to sites, in one profile at a time: whether agents
// may act there, and what its pages may use. Browser keeps them; each answer
// is a menu that changes it, or forgets it with Ask again.

import { useCall, useLive, useRead } from "@matter/sdk/window";
import {
  Button,
  ListState,
  MenuField,
  ProblemNotice,
  SearchField,
  SettingRow,
  SettingsCard,
} from "@matter/ui";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { siteName } from "../src/addresses.js";
import {
  GRANT_KINDS,
  GRANT_TITLES,
  type Grant,
  type GrantKind,
  SITE_ANSWERS,
  type SiteAnswer,
} from "../src/model.js";
import { browserService } from "../src/service.js";

/** An answer as the person reads it. */
export function grantLabel(grant: Pick<Grant, "kind" | "allowed">): string {
  return `${GRANT_TITLES[grant.kind]}: ${SITE_ANSWERS[grant.allowed ? "allowed" : "refused"]}`;
}

/** Answers matching every word typed, of one permission when one is chosen. */
export function grantsShown(
  grants: readonly Grant[],
  query: string,
  kind: "all" | GrantKind,
): Grant[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return grants.filter(
    (grant) =>
      (kind === "all" || grant.kind === kind) &&
      words.every((word) => `${grant.site} ${grantLabel(grant)}`.toLowerCase().includes(word)),
  );
}

export function SitesPage() {
  const view = useLive(browserService.view);
  const [profile, setProfile] = useState<string | undefined>();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<"all" | GrantKind>("all");
  const profiles = view?.profiles ?? [];
  const chosen = (
    profiles.find((each) => each.id === profile) ?? profiles.find((each) => each.default)
  )?.id;

  // Read again whenever Browser says the answers changed: `changes` counts them.
  const changes = view?.grants;
  const read = useRead(browserService.grants, chosen ? { profile: chosen } : undefined);
  const previousChanges = useRef(changes);
  const refresh = useEffectEvent(() => read.again());
  useEffect(() => {
    if (previousChanges.current === changes) return;
    previousChanges.current = changes;
    if (changes !== undefined) refresh();
  }, [changes]);

  // Answers read before, for another profile or before a change, wait, unusable, for these.
  const grants = read.kind === "ready" ? read.value : "last" in read ? read.last : undefined;
  const stale = read.kind !== "ready";
  const shown = grantsShown(grants ?? [], query, kind);
  return (
    // Matter supplies the page's group heading above this card.
    <SettingsCard>
      <div className="browser-sites-filter">
        <SearchField
          className="browser-sites-search"
          label="Search sites"
          value={query}
          onValue={setQuery}
        />
        {profiles.length > 1 && (
          <span className="browser-sites-labelled">
            <span>Profile</span>
            <MenuField
              label="Profile"
              value={chosen ?? ""}
              options={profiles.map((each) => ({ value: each.id, label: each.name }))}
              onChange={setProfile}
            />
          </span>
        )}
        <span className="browser-sites-labelled">
          <span>Permission</span>
          <MenuField<"all" | GrantKind>
            label="Permission"
            value={kind}
            options={[
              { value: "all", label: "All" },
              ...GRANT_KINDS.map((each) => ({ value: each, label: GRANT_TITLES[each] })),
            ]}
            onChange={setKind}
          />
        </span>
      </div>
      {read.kind === "failed" && (
        <div className="browser-sites-failed">
          <ProblemNotice problem={read.problem} />
          <Button size="sm" onClick={read.again}>
            Try again
          </Button>
        </div>
      )}

      {grants === undefined || (stale && grants.length === 0) ? (
        read.kind !== "failed" && (
          <ListState className="browser-sites-state" tone="loading">
            Loading…
          </ListState>
        )
      ) : grants.length === 0 ? (
        <ListState className="browser-sites-state" tone="muted">
          No site has asked for anything yet.
        </ListState>
      ) : shown.length === 0 ? (
        <ListState className="browser-sites-state" tone="muted">
          No site matches.
        </ListState>
      ) : (
        <ul className="browser-sites" aria-busy={stale}>
          {shown.map((grant) => (
            <GrantRow
              key={`${grant.profile} ${grant.site} ${grant.kind}`}
              grant={grant}
              stale={stale}
            />
          ))}
        </ul>
      )}
    </SettingsCard>
  );
}

function GrantRow({ grant, stale }: { grant: Grant; stale: boolean }) {
  const answerCall = useCall(browserService.answer);
  return (
    <li title={grant.site}>
      <SettingRow
        name={siteName(grant.site)}
        note={answerCall.problem && <ProblemNotice problem={answerCall.problem} />}
      >
        <span className="browser-site-answer">{GRANT_TITLES[grant.kind]}</span>
        <MenuField
          label={`${siteName(grant.site)}: ${GRANT_TITLES[grant.kind]}`}
          value={grant.allowed ? "allowed" : "refused"}
          options={Object.entries(SITE_ANSWERS).map(([value, label]) => ({
            value: value as SiteAnswer,
            label,
          }))}
          disabled={stale || answerCall.busy}
          onChange={(answer) => {
            void answerCall.run({
              profile: grant.profile,
              site: grant.site,
              kind: grant.kind,
              answer,
            });
          }}
        />
      </SettingRow>
    </li>
  );
}
