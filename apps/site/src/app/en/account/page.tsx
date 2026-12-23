import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { AccountPage } from "@/views/People";

export const metadata = pageMeta("en", both("account"), "My Brixell account", "Create your free Brixell account with Google, choose your public name and manage what you published.");

export default function Page() {
  return <AccountPage lang="en" />;
}
