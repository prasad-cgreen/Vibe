import type { Metadata } from "next";
import { HrWizard } from "@/components/HrWizard";

export const metadata: Metadata = {
  title: "Vibe | Exit Insights",
  description: "Upload exit interview data and see why employees leave",
};

export default function UiPage() {
  return <HrWizard />;
}
