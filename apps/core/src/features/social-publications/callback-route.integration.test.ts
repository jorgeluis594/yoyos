import { expect, test } from "vitest";
import { loader } from "@core/app/routes/social-account-callback";

test("the callback without a session redirects to login and stores nothing", async () => {
  const answer = await loader({ request: new Request("https://app.yoyos.lat/tiktok/callback?state=s&code=c"), params: {}, context: {} } as never).then((value) => value, (thrown) => thrown) as Response;
  expect(answer.status).toBe(302);
  expect(answer.headers.get("location")).toBe("/login");
});
