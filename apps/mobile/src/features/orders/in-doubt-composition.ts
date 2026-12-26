/** How another feature repeats an idempotent write and reads how it failed. It has no adapters, so anything can import it. */
export { repeatWhileInDoubt } from "@mobile/features/orders/application/in-doubt";
export { afterFailedWrite } from "@mobile/features/orders/domain/addition-attempt";
