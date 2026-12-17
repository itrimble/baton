from progress import percent

assert percent(3, 4) == 75
assert percent(0, 0) == 0
assert percent(1, 3) == 33
assert percent(1, 8) == 12
print("4 checks passed")
