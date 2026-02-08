import { Metadata } from "next";

export const metadata: Metadata = {
    title: "Team Knowledge | Ask Anything",
    description: "Ask questions about your team, projects, and systems",
};

export default function CompanyLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    // This layout intentionally doesn't include the admin navigation
    // It's a standalone page for employees to use
    return children;
}
