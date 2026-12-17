{#-
  Two fixes for `dbt test` with dbt-timeplus 1.10.2 on Proton 3:
  - the adapter answers every statement with the text 'OK' where dbt-core 1.10
    expects an AdapterResponse, so dbt stops with "'str' object has no
    attribute 'to_dict'". This stores a real AdapterResponse (store_raw_result).
  - dbt talks to Proton's native port (8463), where a SELECT on a stream is a
    streaming query that never ends. The test query runs with
    query_mode='table', which reads what is stored and returns.
  It does not support --store-failures.
-#}
{%- materialization test, adapter='timeplus' -%}
  {%- set main_sql = get_limit_subquery_sql(sql, config.get('limit')) -%}
  {%- set test_sql = get_test_sql(main_sql, config.get('fail_calc'), config.get('warn_if'), config.get('error_if'), limit=none) ~ "\nsettings query_mode='table'" -%}
  {%- set status, table = adapter.execute(test_sql, fetch=True) -%}
  {%- do store_raw_result('main', message=status | string, code=status | string, rows_affected=-1, agate_table=table) -%}
  {{ return({'relations': []}) }}
{%- endmaterialization -%}
