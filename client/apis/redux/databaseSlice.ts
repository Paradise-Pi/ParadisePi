import { createSlice, PayloadAction } from '@reduxjs/toolkit'
import { Database } from '../../../shared/database'
import { checkServerBootId } from '../serverBootId'
import { ApiCall } from '../wrapper'
import store from './mainStore'

const initialState: Database | null = null as Database | null
const getFromAPIFatActionCreator = (): void => {
	// https://redux.js.org/faq/code-structure/#how-should-i-split-my-logic-between-reducers-and-action-creators-where-should-my-business-logic-go
	ApiCall.get('/database', {})
		.then(response => {
			checkServerBootId(response as Database)
			store.dispatch(storeManually(response as Database))
		})
		.catch(() => {
			// The connection dropped before the reply arrived - it's requested again when the connection comes back
		})
}
export const databaseSlice = createSlice({
	name: 'database',
	initialState,
	reducers: {
		getDatabaseFromAPI: () => {
			getFromAPIFatActionCreator()
		},
		storeManually: (state, action: PayloadAction<Database>) => {
			return (state = action.payload)
		},
		setFromNode: (state, action: PayloadAction<Database>) => {
			return (state = action.payload)
		},
	},
})

// Action creators are generated for each case reducer function
export const { getDatabaseFromAPI, setFromNode, storeManually } = databaseSlice.actions

export default databaseSlice.reducer
