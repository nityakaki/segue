"""Segue's learned models.

datasets.py   builds training data from public DJ research datasets
train.py      trains and evaluates the models, writes data/models/*
models.py     loads trained models for inference inside the engine

Two models are trained on what real DJs actually did:

1. Cue model (EDM-CUE, Argüello et al. 2024, MIT license): 21k cue points
   that four professional DJs placed by hand on ~4.7k EDM tracks. It learns
   which bars of a track DJs choose to mix in or out on.

2. Pair model (DJ Mix Dataset, Kim et al. 2020/2022): tracklists of 5,040
   real DJ mixes from MixesDB. Consecutive tracks are transitions that a
   working DJ chose and played to a crowd. Audio features of each track come
   from its 30-second Deezer preview. It learns what makes two tracks a pair
   a DJ would actually mix, against random pairs from the same pool.
"""
