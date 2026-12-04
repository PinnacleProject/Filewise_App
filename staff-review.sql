--
-- PostgreSQL database dump
--

\restrict VqaWY2dAhtVgsoP5gj8px6NIr9zqqlLtmFsyXHCV9CARRZY9fzAuMECLaNNdmHY

-- Dumped from database version 18.6
-- Dumped by pg_dump version 18.6

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Data for Name: staff; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.staff (id, name, email, password_hash, role, status, must_change_password, joined_at, created_at) FROM stdin;
a9d43b75-56a2-4333-88ed-16b0814f2057	Prasad	prasad@company.com	$2a$12$2SQhhD.Aq29uTM/oeHtamu0VuraqQA2rzTZjfrsbttuIK4Bg6ESy2	partner	active	f	2026-11-02	2026-11-02 10:55:41.387441+05:30
73c8f0e0-74c5-4f4c-ab13-797dbc7ed10d	Shahid	shahid@pinnaclevmrd.in	$2a$12$BZdzaZOsjpWw5pAGozYcfulcbE6Rn3pHNkdMs0u9a5orsylqVbR5i	staff	active	t	2026-12-02	2026-12-02 16:59:16.572332+05:30
\.


--
-- PostgreSQL database dump complete
--

\unrestrict VqaWY2dAhtVgsoP5gj8px6NIr9zqqlLtmFsyXHCV9CARRZY9fzAuMECLaNNdmHY

