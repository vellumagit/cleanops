import { ClientDoor } from "../door";
import { ClientResetForm } from "./reset-form";

export const metadata = { title: "Set a new password" };

export default function ClientResetPage() {
  return (
    <ClientDoor
      title="Set a new password"
      lede="Pick something you’ll remember, or skip passwords entirely and use the emailed link next time."
    >
      <ClientResetForm />
    </ClientDoor>
  );
}
