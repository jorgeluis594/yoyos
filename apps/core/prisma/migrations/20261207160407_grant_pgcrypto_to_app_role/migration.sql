-- A database provisioned by scripts/provision-role.sql revokes the default EXECUTE of new functions from PUBLIC,
-- so the pgcrypto functions created by add_wallet_payment_events are not callable by core_app. Grant the ones the sender sealing uses.
GRANT EXECUTE ON FUNCTION pgp_sym_encrypt(text, text) TO core_app;
GRANT EXECUTE ON FUNCTION pgp_sym_encrypt(text, text, text) TO core_app;
GRANT EXECUTE ON FUNCTION pgp_sym_decrypt(bytea, text) TO core_app;
GRANT EXECUTE ON FUNCTION pgp_sym_decrypt(bytea, text, text) TO core_app;
