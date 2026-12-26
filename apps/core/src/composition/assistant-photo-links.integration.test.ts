import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import { afterAll, beforeAll, expect, test } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { getCompanyId, prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { imageRepository } from "@core/src/shared/images/infrastructure/image-repository";
import { importLinkImage } from "@core/src/shared/images/application/link-images";
import type { ImageStorage } from "@core/src/shared/images/application/images";
import { createPublicLinkDownload } from "@core/src/shared/images/infrastructure/public-link-download";
import { createPhotoLinkPorts, parsePhotoLinkConfig } from "@core/src/composition/assistant-photo-links";
import type { PhotoLink } from "@core/src/features/assistants/domain/photo-link";

const cert = readFileSync(new URL("../shared/images/infrastructure/link-fixtures/test-only-cert.pem", import.meta.url));
const key = readFileSync(new URL("../shared/images/infrastructure/link-fixtures/test-only-key.pem", import.meta.url));
const companyId = randomUUID() as CompanyId;
let server: Server;
let jpeg: Buffer;
let slow = false;
let redirectToLoopback = false;
let hits = 0;

const storage: ImageStorage = {
  upload: async () => ok({ key: `memory/${randomUUID()}` }),
  read: async () => ({ success: false, error: { code: "IMAGE_NOT_FOUND", message: "none" } }),
  getUrl: async (storageKey) => ok(`https://cdn.test/${storageKey}`),
  getSizedUrl: async (storageKey) => ok(`https://cdn.test/${storageKey}`),
  delete: async () => ok(undefined),
};

function createPorts() {
  const { port } = server.address() as AddressInfo;
  const download = createPublicLinkDownload({ resolve: async () => ["93.184.216.34"], connectOptions: { ca: cert }, connectTarget: { address: "127.0.0.1", port } });
  return createPhotoLinkPorts({
    config: parsePhotoLinkConfig({}),
    importLink: (link, company, deadline, limits) => importLinkImage(link, company, deadline, { ...limits, download, storage, repository: imageRepository }),
    companyId: getCompanyId,
  });
}

beforeAll(async () => {
  jpeg = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#c00" } }).jpeg().toBuffer();
  server = createServer({ key, cert }, (_request, response) => {
    hits += 1;
    if (redirectToLoopback) { response.writeHead(302, { location: "https://127.0.0.1/secret.jpg" }); response.end(); return; }
    if (slow) { response.writeHead(200); response.write(Buffer.alloc(10)); return; }
    response.writeHead(200, { "content-type": "image/jpeg" });
    response.end(jpeg);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  await withTenantIsolation(companyId, async () => { await prisma.company.create({ data: { id: companyId, name: "Tienda", country: "PE" } }); });
});

afterAll(async () => {
  server.closeAllConnections();
  server.close();
  await withTenantIsolation(companyId, async () => {
    await prisma.image.deleteMany({});
    await prisma.company.deleteMany({ where: { id: companyId } });
  });
});

test("imports a public https image from a local test server through the guarded agent", async () => {
  slow = false;
  const link = "https://files.test/photos/polo.jpg?token=abc" as PhotoLink;
  const [outcome] = await withTenantIsolation(companyId, () => createPorts().importLinks([link], new Date(Date.now() + 10_000)));
  expect(outcome).toMatchObject({ kind: "imported", link, image: { sourceUrl: link } });
  const row = await withTenantIsolation(companyId, async () => await prisma.image.findFirst({ where: { id: outcome!.kind === "imported" ? outcome.image.imageId : "" } }));
  expect(row?.sourceUrl).toBe(link);
});

test("refuses a private literal and an http link without any connection", async () => {
  slow = false; hits = 0;
  const links = ["https://192.168.1.10/a.jpg", "http://files.test/a.jpg"] as PhotoLink[];
  const outcomes = await withTenantIsolation(companyId, () => createPorts().importLinks(links, new Date(Date.now() + 10_000)));
  expect(outcomes).toMatchObject([{ kind: "refused", reason: "not_public" }, { kind: "refused", reason: "not_https" }]);
  expect(hits).toBe(0);
});

test("refuses a redirect to loopback after the first hop and never connects to it", async () => {
  slow = false; hits = 0; redirectToLoopback = true;
  try {
    const [outcome] = await withTenantIsolation(companyId, () => createPorts().importLinks(["https://files.test/redirect.jpg" as PhotoLink], new Date(Date.now() + 10_000)));
    expect(outcome).toMatchObject({ kind: "refused", reason: "not_public" });
    expect(hits).toBe(1);
  } finally { redirectToLoopback = false; }
});

test("ends twelve links to a slow server as timeout within the import deadline", async () => {
  slow = true;
  const links = Array.from({ length: 12 }, (_, index) => `https://files.test/slow-${index}.jpg` as PhotoLink);
  const started = Date.now();
  const outcomes = await withTenantIsolation(companyId, () => createPorts().importLinks(links, new Date(Date.now() + 700)));
  expect(outcomes.map((outcome) => outcome.kind === "refused" ? outcome.reason : outcome.kind)).toEqual(Array(12).fill("timeout"));
  expect(Date.now() - started).toBeLessThan(2000);
});
