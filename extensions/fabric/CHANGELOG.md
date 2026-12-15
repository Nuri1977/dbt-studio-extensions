# Changelog

## 0.1.1

- The tile, form and connection list now show Microsoft Fabric's own product icon (from Microsoft's `@fabric-msft/svg-icons`), in place of a plain database drawing.

## 0.1.0

- Microsoft Fabric connection (Warehouse, or a Lakehouse SQL analytics endpoint): tile, form, test, SQL Editor and Notebooks queries with Stop, Data tree.
- Microsoft Entra ID sign-in: browser, service principal, Azure CLI, default credential, or user and password.
- **Find warehouses**: lists a workspace's warehouses and Lakehouse SQL endpoints through the Fabric REST API and fills in the form.
- Notebook cells: Studio's `LIMIT` row cap becomes `TOP` or `OFFSET/FETCH`.
- Saving the form puts the login in Studio's keystore.
- Queries through the pure-JavaScript `mssql` driver (12.8.4) with `@azure/identity` (4.14.1) and `@azure/msal-node` (7.2.4), bundled in `vendor/mssql.js`.
- dbt support: `dbt-fabric` (`type: fabric`) profiles, for the v1 (Python) engine.
- Rosetta CLI JDBC URL (`jdbc:sqlserver://`, Microsoft JDBC Driver for SQL Server).
