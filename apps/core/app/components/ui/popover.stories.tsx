import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "./button";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

const meta = { title: "Design System/Components/Popover", component: Popover } satisfies Meta<typeof Popover>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Basic: Story = {
  name: "Básico",
  render: () => (
    <Popover defaultOpen>
      <PopoverTrigger asChild><Button variant="outline">Estado</Button></PopoverTrigger>
      <PopoverContent>
        <p className="font-medium">Kira Store</p>
        <p className="text-muted-foreground">Actualizado hoy, 21:23</p>
        <Button variant="outline">Desconectar</Button>
      </PopoverContent>
    </Popover>
  ),
};
