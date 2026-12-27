import { createPrepareTicket } from "@mobile/features/tickets/application/prepare-ticket";
import { createTicketApi } from "@mobile/features/tickets/infrastructure/ticket-api";
import { ticketOutput } from "@mobile/features/tickets/infrastructure/ticket-output";
import { request } from "@mobile/composition/auth";

export const tickets = { prepare: createPrepareTicket(createTicketApi(request)), ...ticketOutput };
