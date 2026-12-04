import { createContext, useContext } from 'react';

export const SearchContext = createContext('');

export const useSearchQuery = () => useContext(SearchContext);

export const useSearching = () => useContext(SearchContext) !== '';
