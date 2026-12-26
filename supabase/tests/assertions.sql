create function pg_temp.expect(ok boolean, label text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'Failed: %', label; end if;
  raise notice 'PASS %', label;
end $$;
create function pg_temp.reject(statement text, state text, label text) returns void language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    if sqlstate <> state then raise; end if;
    raise notice 'PASS %', label;
    return;
  end;
  raise exception 'Unexpected success: %', label;
end $$;
