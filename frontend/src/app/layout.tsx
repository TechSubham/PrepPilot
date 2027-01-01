import type { Metadata } from "next";
import { GeistMono } from "geist/font/mono";
import "@fontsource/cormorant-garamond/latin-700.css";
import "@fontsource/cormorant-garamond/latin-700-italic.css";
import "@fontsource/dm-sans/latin-400.css";
import "@fontsource/dm-sans/latin-500.css";
import "@fontsource/dm-sans/latin-600.css";
import "@fontsource/dm-sans/latin-700.css";
import "./globals.css";
import "./workspace.css";
import "./glass.css";
import { WorkspaceNavigation } from "@/components/workspace-navigation";

export const metadata: Metadata = {
  title: "PrepPilot AI",
  description:
    "Practice interviews based on your resume, projects and target role. Review feedback and plan your next session.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${GeistMono.variable} antialiased`}>
      <body>
        <WorkspaceNavigation />
        {children}
      </body>
    </html>
  );
}
