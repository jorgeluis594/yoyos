import { deliveryDispatchHeader } from "@shared/contracts/delivery-dispatch";

/** Whether the client understands dispatch days. Without the header, core answers the shapes installed apps parse. */
export function readsDispatch(request: Readonly<{ header(name: string): string | undefined }>): boolean {
  return request.header(deliveryDispatchHeader) === "1";
}
