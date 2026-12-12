import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "./button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "./dropdown-menu";

const meta = { title: "Design System/Components/DropdownMenu", component: DropdownMenu } satisfies Meta<typeof DropdownMenu>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Basic: Story = {
  name: "Básico",
  render: () => (
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger asChild><Button variant="outline">Emitir comprobante</Button></DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem>Boleta</DropdownMenuItem>
        <DropdownMenuItem>Factura</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Completa tus datos de facturación para emitir.</DropdownMenuLabel>
        <DropdownMenuItem variant="destructive">Cancelar pedido</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
};
