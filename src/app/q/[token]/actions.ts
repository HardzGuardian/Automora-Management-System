"use server";

import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { DomainError } from "@/lib/errors";
import { submitPublicDecision } from "@/modules/quotations";

export type PublicDecisionState = { error?: string; submitted?: "accepted" | "rejected" };

export async function submitPublicDecisionAction(
  _prev: PublicDecisionState,
  fd: FormData,
): Promise<PublicDecisionState> {
  const token = String(fd.get("token") ?? "");
  const decision = String(fd.get("decision") ?? "") as "accepted" | "rejected";
  const selectedOptionId = fd.get("selectedOptionId") ? String(fd.get("selectedOptionId")) : null;
  const comment = fd.get("comment") ? String(fd.get("comment")) : null;
  const confirmed = fd.get("confirmAccept") === "on";

  if (decision === "accepted" && !confirmed) {
    return { error: "Please check the confirmation box before accepting the quotation." };
  }

  try {
    const hdrs = await headers();
    const ip = hdrs.get("x-forwarded-for") ?? hdrs.get("x-real-ip") ?? "";
    const ua = hdrs.get("user-agent") ?? "";
    const ipHash = ip ? createHash("sha256").update(ip).digest("hex").slice(0, 16) : null;

    await submitPublicDecision(
      token,
      { decision, selectedOptionId, comment },
      { userAgent: ua.slice(0, 250), ipHash },
    );
    revalidatePath(`/q/${token}`);
    return { submitted: decision };
  } catch (err) {
    if (err instanceof DomainError) return { error: err.message };
    return { error: "Unable to record your decision right now. Please try again." };
  }
}
