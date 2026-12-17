import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getAdminRoleFromCookies } from "@/lib/auth";
import { CreateEventForm } from "@/components/admin/create-event-form";
import { AdminPageSkeleton } from "@/components/skeletons/admin-skeletons";

export const metadata = {
  title: "Create Event · Admin Console · GDG on Campus VCET",
};

async function CreateEventContent() {
  await connection();
  const role = await getAdminRoleFromCookies();
  if (!role) {
    redirect("/admin/console/login");
  }
  if (role !== "admin") {
    redirect("/admin/console");
  }

  return <CreateEventForm />;
}

export default function CreateEventPage() {
  return (
    <Suspense fallback={<AdminPageSkeleton />}>
      <CreateEventContent />
    </Suspense>
  );
}
