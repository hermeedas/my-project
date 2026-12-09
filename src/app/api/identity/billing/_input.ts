import { z } from "zod";
import { billingTerms } from "@/core/identity/billing";
import { claimSchema } from "../_shared";

export const billingInput=z.discriminatedUnion("action",[
  z.strictObject({action:z.literal("quote"),claim:claimSchema}),
  z.strictObject({action:z.literal("checkout"),id:z.uuid(),terms:z.literal(billingTerms)}),
  z.strictObject({action:z.literal("reconcile"),id:z.uuid()}),
]);
