import { ReactNode } from "react";
import { MergeStudioProvider } from "./context";
import { MergeStudioShell } from "./merge-studio-shell";

export default function MergeStudioLayout({ children }: { children: ReactNode }) {
  return (
    <MergeStudioProvider>
      <MergeStudioShell>{children}</MergeStudioShell>
    </MergeStudioProvider>
  );
}
