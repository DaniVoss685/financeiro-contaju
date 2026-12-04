-- Lixeira: o que é excluído em Contas a Pagar, Contas a Receber e Vendas fica guardado por 30 dias
-- e pode ser recuperado. Aditiva e idempotente: só cria a tabela e a função; não mexe em dado existente.
--
-- Como funciona:
--  - Ao excluir, o sistema grava aqui uma cópia completa (lançamento + baixas + movimentações, ou venda +
--    lançamentos dela) e depois apaga normalmente (com a marca em contaju_deleted_records, que impede um
--    aparelho com cópia velha de recriar).
--  - Recuperar (função contaju_trash_restore) tira essas marcas e devolve a cópia ao sistema, que grava de novo.

create table if not exists public.contaju_trash (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  kind text not null check (kind in ('PAGAR', 'RECEBER', 'VENDA')),
  record_id text not null,
  label text not null default '',
  counterparty_name text,
  amount numeric(15, 2) not null default 0,
  due_date date,
  payload jsonb not null,
  deleted_at timestamptz not null default now(),
  deleted_by text,
  expires_at timestamptz not null default (now() + interval '30 days'),
  restored_at timestamptz,
  restored_by text
);

create index if not exists contaju_trash_org_open_idx
  on public.contaju_trash (org_id, deleted_at desc)
  where restored_at is null;

alter table public.contaju_trash enable row level security;

drop policy if exists contaju_trash_select on public.contaju_trash;
create policy contaju_trash_select on public.contaju_trash
  for select to authenticated
  using (public.contaju_can_access_org(org_id));

drop policy if exists contaju_trash_insert on public.contaju_trash;
create policy contaju_trash_insert on public.contaju_trash
  for insert to authenticated
  with check (public.contaju_can_access_org(org_id));
-- Sem update/delete pelo navegador: recuperar só pela função abaixo.

-- Recupera um item da lixeira: confere a empresa, tira as marcas de "apagado" dos registros da cópia
-- e devolve a cópia para o sistema gravar de novo.
create or replace function public.contaju_trash_restore(p_id uuid, p_user text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v public.contaju_trash%rowtype;
begin
  select * into v from public.contaju_trash where id = p_id for update;
  if not found then
    raise exception 'Item não encontrado na lixeira.';
  end if;
  if not public.contaju_can_access_org(v.org_id) then
    raise exception 'Sem permissão para esta empresa.';
  end if;
  if v.restored_at is not null then
    raise exception 'Este item já foi recuperado.';
  end if;
  if v.expires_at <= now() then
    raise exception 'O prazo para recuperar este item terminou.';
  end if;

  delete from public.contaju_deleted_records d
  where d.org_id = v.org_id
    and (
      (d.table_name = 'contaju_financial_titles'    and d.record_id in (select x->>'id' from jsonb_array_elements(coalesce(v.payload->'titles', '[]'::jsonb)) x))
   or (d.table_name = 'contaju_settlements'         and d.record_id in (select x->>'id' from jsonb_array_elements(coalesce(v.payload->'settlements', '[]'::jsonb)) x))
   or (d.table_name = 'contaju_financial_movements' and d.record_id in (select x->>'id' from jsonb_array_elements(coalesce(v.payload->'movements', '[]'::jsonb)) x))
   or (d.table_name = 'contaju_sales'               and d.record_id in (select x->>'id' from jsonb_array_elements(coalesce(v.payload->'sales', '[]'::jsonb)) x))
    );

  update public.contaju_trash
     set restored_at = now(), restored_by = left(coalesce(p_user, ''), 120)
   where id = p_id;

  return v.payload;
end;
$$;

revoke all on function public.contaju_trash_restore(uuid, text) from public, anon;
grant execute on function public.contaju_trash_restore(uuid, text) to authenticated;
