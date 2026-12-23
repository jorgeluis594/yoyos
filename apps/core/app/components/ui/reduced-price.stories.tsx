import type { Meta, StoryObj } from "@storybook/react-vite";
import { ReducedPrice } from "./reduced-price";

const meta = { title: "Design System/Components/ReducedPrice", component: ReducedPrice } satisfies Meta<typeof ReducedPrice>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Basico: Story = {
  name: "Básico",
  args: { regular: "S/ 50.00", price: "S/ 40.00", spokenText: "Antes S/ 50.00, ahora S/ 40.00" },
};

export const Grande: Story = {
  args: { regular: "S/ 1,250.00", price: "S/ 999.90", spokenText: "Antes S/ 1,250.00, ahora S/ 999.90", className: "text-2xl font-bold" },
};
