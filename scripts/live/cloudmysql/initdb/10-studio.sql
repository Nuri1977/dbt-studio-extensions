-- A user that signs in with a token sent in clear text over TLS, as an RDS
-- IAM user (IDENTIFIED WITH AWSAuthenticationPlugin AS 'RDS') or an Azure
-- Entra user (aad_auth) does. Here the PAM service studio-token checks it.
CREATE USER IF NOT EXISTS 'studio_iam'@'%' IDENTIFIED WITH auth_pam_compat AS 'studio-token';
CREATE DATABASE IF NOT EXISTS demo;
GRANT ALL PRIVILEGES ON demo.* TO 'studio_iam'@'%';
GRANT ALL PRIVILEGES ON studio_live.* TO 'studio_iam'@'%';
GRANT PROCESS ON *.* TO 'studio_iam'@'%';
