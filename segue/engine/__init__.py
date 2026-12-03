"""Segue's audio engine.

analysis    -> what a DJ hears in one track (tempo, grid, key, phrases, sections)
harmony     -> Camelot wheel compatibility
candidates  -> every possible (exit A, enter B) moment, described as features
ranker      -> explainable model that scores those moments
techniques  -> which transition style fits a moment
renderer    -> renders the transition to audio, plus the automation behind it
performance -> grades a live transition performed by a learner
"""
