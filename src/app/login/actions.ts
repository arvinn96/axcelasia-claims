"use server";
import { redirect } from "next/navigation";
import { signInAs, signOut } from "@/lib/auth";
import { safeNext } from "@/lib/safe-next";

export async function signInAction(formData: FormData) {
  await signInAs(Number(formData.get("userId")));
  redirect(safeNext(formData.get("next")));
}

export async function signOutAction() {
  await signOut();
  redirect("/login");
}
