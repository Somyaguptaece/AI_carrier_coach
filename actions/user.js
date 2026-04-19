"use server";

import { db } from "@/lib/prisma";
import { auth } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import { generateAIInsights } from "./dashboard";
import { onboardingSchema } from "@/app/lib/schema";

// Server Action: updateUser
// - Validates incoming data with Zod (`onboardingSchema`) to ensure correct types
// - Uses a Prisma transaction (`tx`) for atomic operations
// - Returns a structured response: { success, data, error }
export async function updateUser(data) {
  const { userId } = await auth();
  if (!userId) return { success: false, error: "Unauthorized" };

  // Validate and coerce types using schema (e.g. experience -> number, skills -> string[])
  const parsed = onboardingSchema.safeParse(data);
  if (!parsed.success) {
    return { success: false, error: "Validation failed", data: parsed.error.format() };
  }

  // parsed.data now has normalized types according to schema
  const payload = parsed.data;

  const user = await db.user.findUnique({ where: { clerkUserId: userId } });
  if (!user) return { success: false, error: "User not found" };

  try {
    const result = await db.$transaction(
      async (tx) => {
        // Check if industry insight exists
        let industryInsight = await tx.industryInsight.findUnique({
          where: { industry: payload.industry },
        });

        // Create industryInsight if missing (use tx to keep it in the same transaction)
        if (!industryInsight) {
          const insights = await generateAIInsights(payload.industry);

          industryInsight = await tx.industryInsight.create({
            data: {
              industry: payload.industry,
              ...insights,
              nextUpdate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
            },
          });
        }

        const updatedUser = await tx.user.update({
          where: { id: user.id },
          data: {
            industry: payload.industry,
            experience: payload.experience,
            bio: payload.bio ?? null,
            skills: payload.skills ?? [],
          },
        });

        return { updatedUser, industryInsight };
      },
      { timeout: 10000 }
    );

    revalidatePath("/");
    return { success: true, data: result.updatedUser };
  } catch (error) {
    // Log full error for debugging and return structured error
    console.error("Error updating user and industry:", error);
    return { success: false, error: error?.message || String(error) };
  }
}

export async function getUserOnboardingStatus() {
  const { userId } = await auth();
  if (!userId) return { isOnboarded: false };

  try {
    const found = await db.user.findUnique({
      where: { clerkUserId: userId },
      select: { industry: true },
    });

    return { isOnboarded: !!found?.industry };
  } catch (error) {
    console.error("Error checking onboarding status:", error);
    return { isOnboarded: false };
  }
}
