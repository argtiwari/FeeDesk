import Redirect from "./redirect";
export const metadata = { robots: { index: false, follow: false } };
export const dynamicParams = false;
export function generateStaticParams() {
  return [
    "students",
    "classes",
    "collect",
    "pending",
    "reports",
    "settings",
    "profile",
  ].map((legacy) => ({ legacy }));
}
export default async function Legacy({
  params,
}: {
  params: Promise<{ legacy: string }>;
}) {
  const { legacy } = await params;
  return <Redirect to={"/demo/" + legacy + "/"} />;
}
