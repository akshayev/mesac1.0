import { createFileRoute } from "@tanstack/react-router";
import { AboutPage } from "./about";
import { loadActivities } from "@/data/site";
import { pageHead } from "@/lib/seo";

export const Route = createFileRoute("/about-mesac")({
  loader: () => loadActivities(),
  head: () =>
    pageHead({
      title: "About MESAC — CUSAT Mechanical Association",
      description:
        "The Mechanical Engineering Students Association of CUSAT (MESAC) is a registered association established in July 2005.",
      path: "/about-mesac",
    }),
  component: function AboutMesac() {
    return <AboutPage activities={Route.useLoaderData()} />;
  },
});
