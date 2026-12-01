// Browser's own settings page: what is chosen among things known only as
// Browser runs (the profile new tabs open in, the folder downloads go to),
// and the person's profiles, each with its own sign-ins, history and
// answers. Where searches go and asking where to save are Matter's rows,
// drawn on Browser's Settings tab above this page (`settings` in service.ts);
// these are rows of the same kind, a name and its control on one line.
import { problemOf } from "@matter/sdk";
import type { QuarkViewProps } from "@matter/sdk/window";
import { useCall, useLive } from "@matter/sdk/window";
import {
  Button,
  ConfirmModal,
  MenuField,
  ProblemNotice,
  SettingRow,
  SettingsCard,
  TextField,
  Tooltip,
} from "@matter/ui";
import { useState } from "react";
import { type Choices, PROFILE_NAME_MAX } from "../src/model.js";
import { browserService } from "../src/service.js";
import type { ProfileView } from "../src/view.js";
import { Icon } from "./icons.js";

/** What failed, as the window says it. */
type Problem = ReturnType<typeof problemOf>;

export function SettingsPage({ client }: QuarkViewProps) {
  const view = useLive(browserService.view);
  const addProfileCall = useCall(browserService.addProfile);
  const clearProfileCall = useCall(browserService.clearProfile);
  const configureCall = useCall(browserService.configure);
  const removeProfileCall = useCall(browserService.removeProfile);
  const renameProfileCall = useCall(browserService.renameProfile);
  const [problem, setProblem] = useState<Problem | undefined>();
  const [adding, setAdding] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | undefined>();
  const [confirming, setConfirming] = useState<
    { profile: ProfileView; remove: boolean } | undefined
  >();
  const { choices, profiles } = view;
  const run = (work: Promise<unknown>) => {
    setProblem(undefined);
    void work.catch((error) => setProblem(problemOf(error)));
  };
  const set = (change: Partial<Choices>) => run(configureCall.run(change));

  return (
    <>
      <ProblemNotice
        problem={[
          addProfileCall.problem,
          clearProfileCall.problem,
          configureCall.problem,
          removeProfileCall.problem,
          renameProfileCall.problem,
        ].find((failure) => failure)}
      />
      {problem && <ProblemNotice problem={problem} />}
      <SettingsCard>
        <SettingRow name="Profile for new tabs">
          <MenuField
            label="Profile for new tabs"
            disabled={configureCall.busy}
            value={choices.newTabProfile ?? profiles.find((each) => each.default)?.id ?? ""}
            options={profiles.map((profile) => ({ value: profile.id, label: profile.name }))}
            onChange={(profile) => set({ newTabProfile: profile })}
          />
        </SettingRow>
        <SettingRow name="Downloads go to">
          <FolderRow
            folder={choices.downloadsFolder}
            pick={() => client.pickDirectory("Where downloads go")}
            onChosen={(folder) => set({ downloadsFolder: folder })}
            onFailed={(error) => setProblem(problemOf(error))}
          />
        </SettingRow>
      </SettingsCard>
      <SettingsCard title="Profiles">
        {profiles.map((profile) => (
          <SettingRow
            key={profile.id}
            name={profile.name}
            note={
              profile.clear?.state === "failed" ? (
                <ProblemNotice problem={profile.clear.problem} />
              ) : undefined
            }
          >
            {renaming?.id === profile.id ? (
              <form
                className="browser-profile-rename"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (renaming.name.trim())
                    run(renameProfileCall.run({ id: profile.id, name: renaming.name }));
                  setRenaming(undefined);
                }}
              >
                <TextField
                  size="sm"
                  aria-label={`New name for ${profile.name}`}
                  value={renaming.name}
                  maxLength={PROFILE_NAME_MAX}
                  autoFocus
                  onChange={(event) => setRenaming({ id: profile.id, name: event.target.value })}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      setRenaming(undefined);
                    }
                  }}
                />
                <Button size="sm" type="submit" variant="primary">
                  Save
                </Button>
              </form>
            ) : (
              <span className="browser-profile-actions">
                {!profile.default && (
                  <Tooltip label="Rename">
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<Icon name="annotate" />}
                      aria-label={`Rename ${profile.name}`}
                      onClick={() => setRenaming({ id: profile.id, name: profile.name })}
                    />
                  </Tooltip>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={profile.clear?.state === "running"}
                  onClick={() => setConfirming({ profile, remove: false })}
                >
                  {profile.clear?.state === "running" ? "Clearing…" : "Clear browsing data"}
                </Button>
                {!profile.default && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={profile.clear?.state === "running"}
                    onClick={() => setConfirming({ profile, remove: true })}
                  >
                    Remove
                  </Button>
                )}
              </span>
            )}
          </SettingRow>
        ))}
        <SettingRow name="New profile">
          <form
            className="browser-profile-add"
            onSubmit={(event) => {
              event.preventDefault();
              if (!adding.trim()) return;
              run(
                addProfileCall.run({ name: adding }).then((added) => {
                  if (added.ok) setAdding("");
                }),
              );
            }}
          >
            <TextField
              size="sm"
              aria-label="New profile's name"
              placeholder="Such as Work"
              value={adding}
              maxLength={PROFILE_NAME_MAX}
              onChange={(event) => setAdding(event.target.value)}
            />
            <Button size="sm" type="submit" busy={addProfileCall.busy} disabled={!adding.trim()}>
              Add
            </Button>
          </form>
        </SettingRow>
      </SettingsCard>
      {confirming && (
        <ConfirmModal
          title={
            confirming.remove
              ? `Remove ${confirming.profile.name}?`
              : `Clear ${confirming.profile.name}'s browsing data?`
          }
          body={
            confirming.remove
              ? "Its tabs close, and its sign-ins, history and site permissions are deleted."
              : "Its tabs close, and it's signed out of every site. Its history and site permissions are deleted."
          }
          destructive
          confirmLabel={confirming.remove ? "Remove profile" : "Clear browsing data"}
          onConfirm={() => {
            const { profile, remove } = confirming;
            setConfirming(undefined);
            run(
              remove
                ? removeProfileCall.run({ id: profile.id })
                : clearProfileCall.run({ id: profile.id }),
            );
          }}
          onCancel={() => setConfirming(undefined)}
        />
      )}
    </>
  );
}

/** Where downloads go, and Change…, which asks Matter for the system's
 * folder chooser. While it is asked the row says so and stays usable: a
 * chooser that never opens (as under some Linux desktops) can be asked
 * again, and one that fails says why. */
export function FolderRow({
  folder,
  pick,
  onChosen,
  onFailed,
}: {
  folder: string | undefined;
  pick(): Promise<string | null>;
  onChosen(folder: string): void;
  onFailed(error: unknown): void;
}) {
  const [waiting, setWaiting] = useState(0);
  const change = () => {
    setWaiting((was) => was + 1);
    void pick()
      .then((chosen) => chosen && onChosen(chosen))
      .catch(onFailed)
      .finally(() => setWaiting((was) => was - 1));
  };
  return (
    <div className="browser-settings-folder-row">
      <span className="browser-settings-folder" title={folder}>
        {folder ?? "Your Downloads folder"}
      </span>
      <Button size="sm" variant="ghost" onClick={change}>
        Change…
      </Button>
      {waiting > 0 && (
        <p className="browser-settings-hint" role="status">
          Waiting for the folder chooser. If no window opened, press Change… again.
        </p>
      )}
    </div>
  );
}
