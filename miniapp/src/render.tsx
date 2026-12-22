import { renderToString } from "react-dom/server";
import { PublicSite } from "./site/PublicSite";
export { pages } from "./site/routes";
export function render(path: string) {
  return renderToString(
    <PublicSite
      path={path}
      authed={false}
      onLogin={() => {}}
      onOpenApp={() => {}}
    />,
  );
}
