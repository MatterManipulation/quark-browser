// The person's profiles: which there are, the Default one, and their names,
// each taken while no other name is.
import { randomUUID } from "node:crypto";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import { ProfileNameTaken, ProfileNotFound } from "../failures.js";
import type { Profile } from "../model.js";
import type { Core } from "./core.js";

export const profiles = (core: Core) => core.profiles.get.pipe(Effect.map((file) => file.profiles));

export const profileOf = (core: Core, id: string) =>
  profiles(core).pipe(
    Effect.flatMap((all) => {
      const found = all.find((profile) => profile.id === id);
      return found ? Effect.succeed(found) : Effect.fail(new ProfileNotFound());
    }),
  );

/** The person's Default profile, which agents use unless asked. */
export const defaultProfile = (core: Core) =>
  profiles(core).pipe(
    Effect.flatMap((all) => {
      const found = all.find((profile) => profile.default) ?? all[0];
      return found ? Effect.succeed(found) : Effect.fail(new ProfileNotFound());
    }),
  );

const taken = (all: readonly Profile[], name: string, except?: string) =>
  all.some((profile) => profile.id !== except && profile.name.toLowerCase() === name.toLowerCase());

/** `naming` lets one name in at a time: a name is checked against the names
 * there when it is taken. */
export const addProfile = (core: Core, naming: Semaphore.Semaphore, name: string) =>
  Semaphore.withPermit(
    naming,
    Effect.gen(function* () {
      if (taken(yield* profiles(core), name)) return yield* new ProfileNameTaken({ profile: name });
      const id = randomUUID();
      yield* core.profiles.change((file) => {
        file.profiles.push({ id, name });
      });
      return id;
    }),
  );

export const renameProfile = (core: Core, naming: Semaphore.Semaphore, id: string, name: string) =>
  Semaphore.withPermit(
    naming,
    Effect.gen(function* () {
      yield* profileOf(core, id);
      if (taken(yield* profiles(core), name, id))
        return yield* new ProfileNameTaken({ profile: name });
      yield* core.profiles.change((file) => {
        const found = file.profiles.find((profile) => profile.id === id);
        if (found) found.name = name;
      });
    }),
  );
