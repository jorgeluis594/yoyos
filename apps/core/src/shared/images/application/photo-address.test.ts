import { expect, test } from "vitest";
import { originalPhotoUrl, sizedPhotoUrl } from "@core/src/shared/images/application/photo-address";

const options = "fit=scale-down,format=auto,onerror=redirect";
const original = "https://img.example.test/key";

test("a small photo address asks for 400 px and a large one for 1200 px, never enlarging and redirecting to the original on error", () => {
  expect(sizedPhotoUrl(original, "small")).toBe(`https://img.example.test/cdn-cgi/image/width=400,${options}/key`);
  expect(sizedPhotoUrl(original, "large")).toBe(`https://img.example.test/cdn-cgi/image/width=1200,${options}/key`);
});

test("the resize segment goes before the path prefix of the public base and keeps the encoded key", () => {
  expect(sizedPhotoUrl("https://img.example.test/prefix/a%2Fb%20c", "small")).toBe(`https://img.example.test/cdn-cgi/image/width=400,${options}/prefix/a%2Fb%20c`);
});

test("the original address comes back from a small and from a large one", () => {
  for (const address of [original, "https://img.example.test/prefix/a%2Fb%20c", "http://localhost:9001/images/key"]) {
    expect(originalPhotoUrl(sizedPhotoUrl(address, "small"))).toBe(address);
    expect(originalPhotoUrl(sizedPhotoUrl(address, "large"))).toBe(address);
  }
});

test("an address that core did not resize comes back unchanged, one resized by another site included", () => {
  for (const address of [original, "blob:https://img.example.test/1", "not a URL", "",
    "https://other.test/cdn-cgi/image/width=300,format=auto/a.jpg",
    `https://other.test/a/cdn-cgi/image/width=400,${options}/a.jpg`]) {
    expect(originalPhotoUrl(address)).toBe(address);
  }
});
