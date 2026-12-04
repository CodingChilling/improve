-- Ascenso · compartir ramas de los mapas con otras cuentas
--
-- Se ejecuta una vez, después de 001_inicial.sql: panel → SQL Editor → pegar todo → Run.
-- Se puede volver a ejecutar sin peligro (no borra datos).
--
-- Un «espacio» es una rama compartida (o un mapa entero). Tiene su propia clave, que el servidor nunca ve:
-- cada miembro la guarda envuelta con su propia clave de datos, y quien recibe un enlace de invitación la lleva
-- en el fragmento (#) de la dirección, que el navegador no envía. Aquí solo hay texto cifrado, como en «cambios».
--
--   espacios         quién lo comparte y su información (título, raíz…), cifrada con la clave del espacio
--   miembros         quién está dentro y con qué permiso: dueño, editor (puede editar) o lector (solo lectura)
--   invitaciones     enlaces de invitación: solo el hash del secreto, con caducidad y número de usos
--   cambios_espacio  como «cambios», pero de un espacio: lo leen sus miembros y solo lo amplían dueño y editores

-- ---------------------------------------------------------------- tablas
create table if not exists public.espacios (
  id      uuid primary key default gen_random_uuid(),
  dueno   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  info    text not null,                       -- cifrado con la clave del espacio
  creado  timestamptz not null default now(),
  constraint espacios_tamano check (length(info) <= 20000)
);

create table if not exists public.miembros (
  espacio         uuid not null references public.espacios (id) on delete cascade,
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  rol             text not null check (rol in ('dueno', 'editor', 'lector')),
  clave_envuelta  text not null,               -- la clave del espacio, cifrada con la clave de datos de este miembro
  nombre          text not null default '',    -- cifrado con la clave del espacio
  unido           timestamptz not null default now(),
  primary key (espacio, user_id),
  constraint miembros_tamano check (length(clave_envuelta) <= 1000 and length(nombre) <= 1000)
);
create index if not exists miembros_por_usuario on public.miembros (user_id);

create table if not exists public.invitaciones (
  id          uuid primary key default gen_random_uuid(),
  espacio     uuid not null references public.espacios (id) on delete cascade,
  rol         text not null check (rol in ('editor', 'lector')),
  token_hash  text not null,                   -- SHA-256 (hex) del secreto del enlace
  caduca      timestamptz,                     -- null: no caduca
  usos_max    integer check (usos_max is null or usos_max > 0),   -- null: sin límite
  usos        integer not null default 0,
  creado      timestamptz not null default now(),
  constraint invitaciones_tamano check (length(token_hash) = 64)
);
create index if not exists invitaciones_por_espacio on public.invitaciones (espacio);

create table if not exists public.cambios_espacio (
  seq          bigserial primary key,
  espacio      uuid not null references public.espacios (id) on delete cascade,
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  dispositivo  text not null,
  registro     text not null,                  -- HMAC(clave del espacio, tabla:id)
  datos        text not null,                  -- AES-256-GCM con la clave del espacio
  creado       timestamptz not null default now(),
  constraint cambios_espacio_tamano check (length(dispositivo) <= 40 and length(registro) <= 64 and length(datos) <= 8000000)
);
create index if not exists cambios_espacio_orden on public.cambios_espacio (espacio, seq);

-- Como en «cambios»: el número de orden se da con las inserciones de cada espacio en fila, y el autor es quien inserta
create or replace function public.cambios_espacio_antes_de_insertar() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.user_id := auth.uid();
  new.creado := now();
  perform pg_advisory_xact_lock(hashtextextended('espacio:' || new.espacio::text, 0));
  new.seq := nextval('public.cambios_espacio_seq_seq'::regclass);
  return new;
end $$;
drop trigger if exists cambios_espacio_antes_de_insertar on public.cambios_espacio;
create trigger cambios_espacio_antes_de_insertar before insert on public.cambios_espacio
  for each row execute function public.cambios_espacio_antes_de_insertar();

-- ---------------------------------------------------------------- quién puede qué (sin pasar por la RLS, para no dar vueltas)
create or replace function public.es_miembro(e uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.miembros m where m.espacio = e and m.user_id = auth.uid());
$$;
create or replace function public.puede_escribir(e uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.miembros m where m.espacio = e and m.user_id = auth.uid() and m.rol in ('dueno', 'editor'));
$$;
create or replace function public.es_dueno(e uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.espacios s where s.id = e and s.dueno = auth.uid());
$$;
-- Para las carpetas de Storage, donde el espacio llega como texto (y puede no ser un uuid)
create or replace function public.es_miembro_texto(e text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.miembros m where m.espacio::text = e and m.user_id = auth.uid());
$$;
create or replace function public.puede_escribir_texto(e text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.miembros m where m.espacio::text = e and m.user_id = auth.uid() and m.rol in ('dueno', 'editor'));
$$;

-- Los cambios de un miembro: el dueño cambia los permisos de los demás; cada uno, su nombre y su clave envuelta.
-- Nadie se hace dueño ni deja de serlo.
create or replace function public.miembros_antes_de_cambiar() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.espacio <> old.espacio or new.user_id <> old.user_id then raise exception 'no se puede mover a un miembro' using errcode = '42501'; end if;
  if new.rol <> old.rol then
    if old.rol = 'dueno' or new.rol = 'dueno' or not public.es_dueno(old.espacio) then
      raise exception 'solo el dueño cambia los permisos' using errcode = '42501';
    end if;
  end if;
  if (new.clave_envuelta <> old.clave_envuelta or new.nombre <> old.nombre) and old.user_id <> auth.uid() then
    raise exception 'solo cada miembro cambia lo suyo' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists miembros_antes_de_cambiar on public.miembros;
create trigger miembros_antes_de_cambiar before update on public.miembros
  for each row execute function public.miembros_antes_de_cambiar();

-- ---------------------------------------------------------------- permisos y RLS
alter table public.espacios         enable row level security;
alter table public.miembros         enable row level security;
alter table public.invitaciones     enable row level security;
alter table public.cambios_espacio  enable row level security;

revoke all on public.espacios, public.miembros, public.invitaciones, public.cambios_espacio from anon, authenticated;
grant select, insert, delete on public.espacios to authenticated;
grant update (info) on public.espacios to authenticated;
grant select, insert, delete on public.miembros to authenticated;
grant update (rol, clave_envuelta, nombre) on public.miembros to authenticated;
grant select, insert, delete on public.invitaciones to authenticated;
grant select, insert on public.cambios_espacio to authenticated;
grant usage, select on sequence public.cambios_espacio_seq_seq to authenticated;

drop policy if exists espacios_ver on public.espacios;
drop policy if exists espacios_crear on public.espacios;
drop policy if exists espacios_cambiar on public.espacios;
drop policy if exists espacios_quitar on public.espacios;
create policy espacios_ver     on public.espacios for select to authenticated using (dueno = (select auth.uid()) or public.es_miembro(id));
create policy espacios_crear   on public.espacios for insert to authenticated with check (dueno = (select auth.uid()));
create policy espacios_cambiar on public.espacios for update to authenticated using (dueno = (select auth.uid())) with check (dueno = (select auth.uid()));
create policy espacios_quitar  on public.espacios for delete to authenticated using (dueno = (select auth.uid()));

drop policy if exists miembros_ver on public.miembros;
drop policy if exists miembros_crear on public.miembros;
drop policy if exists miembros_cambiar on public.miembros;
drop policy if exists miembros_quitar on public.miembros;
create policy miembros_ver     on public.miembros for select to authenticated using (public.es_miembro(espacio));
-- Directamente solo se da de alta el dueño en su espacio; los demás entran con aceptar_invitacion()
create policy miembros_crear   on public.miembros for insert to authenticated
  with check (user_id = (select auth.uid()) and rol = 'dueno' and public.es_dueno(espacio));
create policy miembros_cambiar on public.miembros for update to authenticated
  using (user_id = (select auth.uid()) or public.es_dueno(espacio)) with check (user_id = (select auth.uid()) or public.es_dueno(espacio));
-- El dueño quita a los demás; cada uno puede salir (el dueño no: deja de compartir borrando el espacio)
create policy miembros_quitar  on public.miembros for delete to authenticated
  using ((public.es_dueno(espacio) and user_id <> (select auth.uid())) or (user_id = (select auth.uid()) and rol <> 'dueno'));

drop policy if exists invitaciones_ver on public.invitaciones;
drop policy if exists invitaciones_crear on public.invitaciones;
drop policy if exists invitaciones_quitar on public.invitaciones;
create policy invitaciones_ver    on public.invitaciones for select to authenticated using (public.es_dueno(espacio));
create policy invitaciones_crear  on public.invitaciones for insert to authenticated with check (public.es_dueno(espacio) and usos = 0);
create policy invitaciones_quitar on public.invitaciones for delete to authenticated using (public.es_dueno(espacio));

-- La «solo lectura» la impone el servidor: un lector puede leer los cambios, pero no añadir ninguno
drop policy if exists cambios_espacio_ver on public.cambios_espacio;
drop policy if exists cambios_espacio_crear on public.cambios_espacio;
create policy cambios_espacio_ver   on public.cambios_espacio for select to authenticated using (public.es_miembro(espacio));
create policy cambios_espacio_crear on public.cambios_espacio for insert to authenticated with check (public.puede_escribir(espacio));

-- ---------------------------------------------------------------- invitaciones
-- Ver una invitación antes de aceptarla (quien la abre aún no es miembro): devuelve la información cifrada del
-- espacio y el permiso, solo si el secreto es correcto y el enlace sigue valiendo
create or replace function public.ver_invitacion(p_espacio uuid, p_token text)
returns table (info text, rol text, caduca timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.info, i.rol, i.caduca
  from public.invitaciones i join public.espacios s on s.id = i.espacio
  where i.espacio = p_espacio
    and i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    and (i.caduca is null or i.caduca > now())
    and (i.usos_max is null or i.usos < i.usos_max)
  limit 1;
$$;

-- Aceptar: da de alta (o actualiza) al miembro con el permiso de la invitación y gasta un uso.
-- Quien ya estaba conserva el permiso mayor (un enlace de lectura no quita el de edición).
create or replace function public.aceptar_invitacion(p_espacio uuid, p_token text, p_clave_envuelta text, p_nombre text)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  inv public.invitaciones%rowtype;
  actual text;
  final text;
begin
  if auth.uid() is null then raise exception 'sin sesión' using errcode = '42501'; end if;
  if length(p_clave_envuelta) > 1000 or length(p_nombre) > 1000 then raise exception 'datos demasiado grandes' using errcode = '22001'; end if;
  select * into inv from public.invitaciones i
   where i.espacio = p_espacio
     and i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
     and (i.caduca is null or i.caduca > now())
     and (i.usos_max is null or i.usos < i.usos_max)
   limit 1 for update;
  if not found then raise exception 'invitacion_no_valida' using errcode = 'P0001'; end if;
  select m.rol into actual from public.miembros m where m.espacio = p_espacio and m.user_id = auth.uid();
  if actual is null then
    insert into public.miembros (espacio, user_id, rol, clave_envuelta, nombre) values (p_espacio, auth.uid(), inv.rol, p_clave_envuelta, p_nombre);
    final := inv.rol;
  else
    final := case when actual = 'dueno' or actual = 'editor' then actual else inv.rol end;
    update public.miembros set rol = final, clave_envuelta = p_clave_envuelta, nombre = p_nombre
     where espacio = p_espacio and user_id = auth.uid();
  end if;
  update public.invitaciones set usos = usos + 1 where id = inv.id;
  return final;
end $$;

revoke all on function public.es_miembro(uuid), public.puede_escribir(uuid), public.es_dueno(uuid),
  public.es_miembro_texto(text), public.puede_escribir_texto(text),
  public.ver_invitacion(uuid, text), public.aceptar_invitacion(uuid, text, text, text) from public, anon;
grant execute on function public.es_miembro(uuid), public.puede_escribir(uuid), public.es_dueno(uuid),
  public.es_miembro_texto(text), public.puede_escribir_texto(text),
  public.ver_invitacion(uuid, text), public.aceptar_invitacion(uuid, text, text, text) to authenticated;

-- ---------------------------------------------------------------- Realtime: aviso de cambios en los espacios
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'cambios_espacio') then
    alter publication supabase_realtime add table public.cambios_espacio;
  end if;
end $$;

-- ---------------------------------------------------------------- Storage: imágenes de las libretas de un espacio
-- En adjuntos/espacios/<espacio>/<etiqueta opaca>: las leen los miembros; las suben y quitan dueño y editores.
drop policy if exists adjuntos_espacio_ver on storage.objects;
drop policy if exists adjuntos_espacio_subir on storage.objects;
drop policy if exists adjuntos_espacio_quitar on storage.objects;
create policy adjuntos_espacio_ver    on storage.objects for select to authenticated
  using (bucket_id = 'adjuntos' and (storage.foldername(name))[1] = 'espacios' and public.es_miembro_texto((storage.foldername(name))[2]));
create policy adjuntos_espacio_subir  on storage.objects for insert to authenticated
  with check (bucket_id = 'adjuntos' and (storage.foldername(name))[1] = 'espacios' and public.puede_escribir_texto((storage.foldername(name))[2]));
create policy adjuntos_espacio_quitar on storage.objects for delete to authenticated
  using (bucket_id = 'adjuntos' and (storage.foldername(name))[1] = 'espacios' and public.puede_escribir_texto((storage.foldername(name))[2]));
