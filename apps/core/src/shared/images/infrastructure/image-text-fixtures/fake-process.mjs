// Stands in for the OCR process. The width of the photo says how it fails.
process.on("message", ({ id, image }) => {
  const width = Buffer.from(image).readUInt32BE(16);
  if (width === 20) throw new Error("uncaught");
  if (width === 30) while (true);
  process.send({ id, text: JSON.stringify(Object.keys(process.env)) });
});
process.on("disconnect", () => process.exit(0));
