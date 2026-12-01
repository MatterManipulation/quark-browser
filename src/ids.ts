// The IDs a place in Browser's window names, in a module that needs only Schema,
// as ui/views.ts may import nothing else.
import * as Schema from "effect/Schema";

/** A tab's ID: `b` and random letters, never reused. */
export const tabIdSchema = Schema.String.check(Schema.isPattern(/^b[a-z0-9]{6,16}$/));
export const profileIdSchema = Schema.String.check(Schema.isUUID());
