// UI half of the Azure Data Explorer (Kusto) extension: the tile, form and
// icon of a Kusto connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.kusto',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for Kusto, so
    // the connection has no dbt profile.
    const descriptor = {
      type: 'kusto',
      displayName: 'Azure Data Explorer (Kusto)',
      aliases: ['adx', 'azure-data-explorer', 'kql'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'bracket', folding: 'none', limit: 'top' } },
      lineageDialect: 'generic',
    };

    const DEFAULT_CLUSTER = 'http://localhost:8080';

    // A plain tile with the letters ADX drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48dGl0bGU+QXp1cmUgRGF0YSBFeHBsb3JlciAoS3VzdG8pIChleHRlbnNpb24gbWFyayk8L3RpdGxlPjxyZWN0IHg9IjQiIHk9IjQiIHdpZHRoPSIxMjAiIGhlaWdodD0iMTIwIiByeD0iMjQiIGZpbGw9IiMzOTQ5QUIiLz48cmVjdCB4PSIyOCIgeT0iODgiIHdpZHRoPSI3MiIgaGVpZ2h0PSI4IiByeD0iNCIgZmlsbD0iI2ZmZmZmZiIgZmlsbC1vcGFjaXR5PSIwLjM1Ii8+PHJlY3QgeD0iMjgiIHk9IjEwMCIgd2lkdGg9IjQ4IiBoZWlnaHQ9IjgiIHJ4PSI0IiBmaWxsPSIjZmZmZmZmIiBmaWxsLW9wYWNpdHk9IjAuMzUiLz48dGV4dCB4PSI2NCIgeT0iNzIiIGZvbnQtZmFtaWx5PSJBcmlhbCwgSGVsdmV0aWNhLCBzYW5zLXNlcmlmIiBmb250LXNpemU9IjQwIiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjZmZmZmZmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj5BRFg8L3RleHQ+PC9zdmc+Cg==';

    const AUTH_OPTIONS = [
      { value: 'none', label: 'No sign-in (the Kusto emulator)', fields: [] },
      {
        value: 'token',
        label: 'Access token',
        fields: [
          {
            name: 'token',
            label: 'Access token',
            type: 'password',
            required: true,
            helperText: 'A Microsoft Entra access token for the cluster, for example from: az account get-access-token --resource <cluster URL>. It expires after about an hour.',
          },
        ],
      },
      {
        value: 'app',
        label: 'App registration (client secret)',
        fields: [
          { name: 'tenantId', label: 'Tenant', required: true, helperText: 'The directory (tenant) ID or domain, such as contoso.onmicrosoft.com' },
          { name: 'clientId', label: 'Client ID', required: true, helperText: 'The application (client) ID of the app registration' },
          { name: 'password', label: 'Client secret', type: 'password', required: true },
        ],
      },
      {
        value: 'azcli',
        label: 'Azure CLI on this computer (az login)',
        fields: [{ name: 'tenantId', label: 'Tenant', helperText: 'Optional: the tenant to ask the Azure CLI for a token from' }],
      },
    ];

    const authFieldsOf = (authType) => (AUTH_OPTIONS.find((option) => option.value === authType) || AUTH_OPTIONS[0]).fields;
    const authTypeOf = (value) => (AUTH_OPTIONS.some((option) => option.value === value) ? value : 'none');

    const emptyConnection = (name) => ({
      type: 'kusto',
      name: name || '',
      clusterUrl: DEFAULT_CLUSTER,
      database: 'NetDefaultDB',
      authType: 'none',
      token: '',
      tenantId: '',
      clientId: '',
      password: '',
      azPath: '',
      queryTimeout: '',
    });

    // The cluster URL with a scheme and no trailing slash; a database in
    // its path moves to the Database field when that is empty.
    const splitClusterUrl = (value, database) => {
      let text = String(value || '').trim();
      if (!text) return { clusterUrl: '', database };
      if (!/^[a-z]+:\/\//i.test(text)) text = `https://${text}`;
      const match = /^([a-z]+:\/\/[^/?#]+)\/?([^/?#]*)/i.exec(text);
      if (!match) return { clusterUrl: text, database };
      let fromPath = match[2] || '';
      try {
        fromPath = decodeURIComponent(fromPath);
      } catch {
        // keep it as typed
      }
      return { clusterUrl: match[1], database: database || fromPath };
    };

    // What is saved: trimmed text, and only the secrets of the chosen sign-in.
    const normalize = (form) => {
      const authType = authTypeOf(form.authType);
      const split = splitClusterUrl(form.clusterUrl, String(form.database || '').trim());
      const timeout = String(form.queryTimeout == null ? '' : form.queryTimeout).trim();
      return {
        ...form,
        type: 'kusto',
        clusterUrl: split.clusterUrl,
        database: split.database,
        authType,
        token: authType === 'token' ? String(form.token || '').trim().replace(/^Bearer\s+/i, '') : '',
        tenantId: authType === 'app' || authType === 'azcli' ? String(form.tenantId || '').trim() : '',
        clientId: authType === 'app' ? String(form.clientId || '').trim() : '',
        password: authType === 'app' ? String(form.password || '') : '',
        azPath: authType === 'azcli' ? String(form.azPath || '').trim() : '',
        queryTimeout: timeout && Number(timeout) > 0 ? Number(timeout) : '',
      };
    };

    // Puts the secret of the sign-in in Studio's keystore (db-token-<name>
    // for an access token, db-password-<name> for a client secret), the way
    // Studio's own forms do on save. A sign-in that does not use a secret
    // removes an old one.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text && set) await set(text, name);
        else if (!text && remove) await remove(name);
      };
      const authType = authTypeOf(conn.authType);
      await put(authType === 'token' ? conn.token : '', secure.setDatabaseToken, secure.deleteDatabaseToken);
      await put(authType === 'app' ? conn.password : '', secure.setDatabasePassword, secure.deleteDatabasePassword);
    };

    // Set by activate: how the form asks the main half for the databases.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const KustoForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'kusto' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [listing, setListing] = React.useState(false);
      const [showAdvanced, setShowAdvanced] = React.useState(false);
      const [isStoring, setIsStoring] = React.useState(false);

      // Studio's keystore. Missing on Studio builds without it.
      const secure = typeof studio.useSecureStorage === 'function' ? studio.useSecureStorage() : null;
      const { data: existing = [] } = studio.useGetConnections();
      const { validateName } = studio.useConnectionNameValidation(existing, connection && connection.id);
      const nameCheck = validateName(form.name);

      const done = (message) => ({
        onSuccess: () => navigate('/app/connections'),
        onError: (error) => setStatus({ severity: 'error', text: `${message}: ${(error && error.message) || error}` }),
      });
      const { mutate: create, isLoading: isCreating } = studio.useConfigureConnection(done('Could not save'));
      const { mutate: update, isLoading: isUpdating } = studio.useUpdateConnection(done('Could not update'));
      const { mutate: test, isLoading: isTesting } = studio.useTestConnection({
        onSuccess: (ok) =>
          setStatus(
            ok === true
              ? { severity: 'success', text: 'Connected.' }
              : { severity: 'error', text: 'The cluster did not answer print ok=1.' },
          ),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const set = (field) => (event) => {
        const { value } = event.target;
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };

      const authType = authTypeOf(form.authType);
      const authFields = authFieldsOf(authType);
      const toSave = () => normalize(form);

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        setIsStoring(true);
        try {
          await storeLogin(secure, toStore);
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not store the login: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half for the databases of the cluster.
      const listDatabases = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('kusto:list-databases', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list databases: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setStatus({
              severity: 'success',
              text: answer.items.length ? `Databases: ${answer.items.join(', ')}` : 'You can see no databases on this cluster.',
            });
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list databases: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
        }
      };

      const renderField = (spec) =>
        h(Mui.TextField, {
          key: spec.name,
          label: spec.label,
          value: form[spec.name] == null ? '' : form[spec.name],
          onChange: set(spec.name),
          size: 'small',
          type: spec.type,
          required: spec.required,
          helperText: spec.helperText,
        });

      const signedIn = authFields.every((spec) => !spec.required || String(form[spec.name] || '').trim());
      const reachable = Boolean(String(form.clusterUrl || '').trim()) && signedIn;

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Azure Data Explorer (Kusto) Connection',
          imageSource: icon,
          onClose: onCancel,
          onSave: save,
          isLoading: isStoring || isCreating || isUpdating,
        }),
        h(
          Mui.Box,
          {
            component: 'form',
            onSubmit: save,
            sx: { maxWidth: 500, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 2 },
          },
          h(Mui.TextField, {
            key: 'name',
            label: 'Connection Name',
            value: form.name,
            onChange: set('name'),
            size: 'small',
            required: true,
            error: Boolean(form.name) && !nameCheck.isValid,
            helperText: form.name && !nameCheck.isValid ? nameCheck.message : '',
          }),
          renderField({
            name: 'clusterUrl',
            label: 'Cluster URL',
            required: true,
            helperText: 'https://<cluster>.<region>.kusto.windows.net, or the Kusto emulator in Docker: http://localhost:8080',
          }),
          renderField({
            name: 'database',
            label: 'Database',
            required: true,
            helperText: 'The database queries run in (the emulator starts with NetDefaultDB). Other databases: database("name").Table',
          }),
          h(
            Mui.Button,
            {
              key: 'list-databases',
              type: 'button',
              size: 'small',
              variant: 'outlined',
              onClick: listDatabases,
              disabled: !ipc || listing || !reachable,
              sx: { alignSelf: 'flex-start' },
            },
            listing ? 'Listing...' : 'List databases',
          ),
          h(
            Mui.TextField,
            { key: 'authType', select: true, label: 'Sign in with', value: authType, onChange: set('authType'), size: 'small' },
            ...AUTH_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          ...authFields.map(renderField),
          h(
            Mui.Button,
            {
              key: 'advanced-toggle',
              type: 'button',
              size: 'small',
              onClick: () => setShowAdvanced((open) => !open),
              sx: { alignSelf: 'flex-start' },
            },
            showAdvanced ? 'Hide advanced settings' : 'Advanced settings',
          ),
          ...(showAdvanced
            ? [
                renderField({
                  name: 'queryTimeout',
                  label: 'Query timeout (seconds)',
                  helperText: 'Optional: the cluster ends a query that runs longer (the servertimeout request option). Empty: the cluster default (4 minutes)',
                }),
                authType === 'azcli' &&
                  renderField({
                    name: 'azPath',
                    label: 'Azure CLI path',
                    helperText: 'Optional: the az program, when it is not on the PATH Studio sees',
                  }),
              ].filter(Boolean)
            : []),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio talks to the cluster over the Kusto REST API, with no driver to install. Queries are KQL; a run that starts with SELECT goes to Kusto\'s T-SQL subset, and one that starts with a dot is a management command. Stop cancels the query on the cluster. There is no dbt adapter for Kusto, so this connection has no dbt profile.',
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Button,
            {
              key: 'test',
              type: 'button',
              variant: 'contained',
              onClick: () => test(toSave()),
              disabled: isTesting || !reachable || !String(form.database || '').trim(),
              sx: { alignSelf: 'flex-start' },
            },
            isTesting ? 'Testing...' : 'Test Connection',
          ),
        ),
      );
    };

    return {
      activate(api) {
        ipc = api.ipc || null;
        // The tile on the add-connection screen, the form, and how the
        // connection shows in lists. Removed again when the extension is
        // disabled.
        api.connections.register({
          descriptor,
          ui: {
            icon,
            accentColor: '#3949AB',
            Form: KustoForm,
            listDetails: (conn) => [conn.clusterUrl || DEFAULT_CLUSTER, conn.database].filter(Boolean).join(' / '),
            // No dbt profile, so no fields to set before dbt runs.
            envFields: [],
            envFieldValue: () => '',
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize, splitClusterUrl, AUTH_OPTIONS },
    };
  },
);
