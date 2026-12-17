-- Percona Server features for the live tests (scripts/live/percona/init.sql).
INSTALL COMPONENT 'file://component_masking_functions';
INSTALL PLUGIN audit_log SONAME 'audit_log.so';
