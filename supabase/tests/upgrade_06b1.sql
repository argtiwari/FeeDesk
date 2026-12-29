-- Legacy upgrade check executed before 20261229000700_fee_generation_foundation.sql.
select count(*) as pre_students from public.students;
select count(*) as pre_classes from public.classes;
select count(*) as pre_batches from public.batches;
